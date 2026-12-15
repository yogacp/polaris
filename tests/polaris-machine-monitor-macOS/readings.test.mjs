import { test } from "node:test";
import assert from "node:assert/strict";
import {
  THRESHOLDS,
  memoryFigures,
  parseDf,
  parseMemTotal,
  parseMemoryPressure,
  parseSwapUsage,
  parseVmStat,
  pressureLevel,
  resolvePressure,
  sample,
} from "../../mods/polaris-machine-monitor-macOS/readings.js";

const DF_HEADER = "Filesystem     1024-blocks      Used Available Capacity iused     ifree %iused  Mounted on";

const DF_SAMPLE = `${DF_HEADER}
/dev/disk3s1s1   239362496  16226832  21582492    43%  458732 215824920    0%   /
/dev/disk3s6     239362496   5244308  21582492    20%       5 215824920    0%   /System/Volumes/VM
/dev/disk3s2     239362496  16079836  21582492    43%    1967 215824920    0%   /System/Volumes/Preboot
/dev/disk3s4     239362496    985580  21582492     5%     474 215824920    0%   /System/Volumes/Update
/dev/disk1s2        512000      6164    494148     2%       1   4941480    0%   /System/Volumes/xarts
/dev/disk1s1        512000      5912    494148     2%      36   4941480    0%   /System/Volumes/iSCPreboot
/dev/disk1s3        512000       916    494148     1%      96   4941480    0%   /System/Volumes/Hardware
/dev/disk3s5     239362496 176568968  21582492    90% 2453726 215824920    1%   /System/Volumes/Data
/dev/disk2s1       5242836   2496560   2725024    48%      72  27250240    0%   /System/Volumes/Update/SFR/mnt1
/dev/disk3s1     239362496  16226832  21582492    43%  458731 215824920    0%   /System/Volumes/Update/mnt1
`;

const DF_WRAPPED = `${DF_HEADER}
/dev/disk3s1s1
             239362496  16226832  21582492    43%  458732 215824920    0%   /
`;

const BACKUP_ROW = "/dev/disk4s1   976490576  488245288  488245288    50%    1234 488245288    0%   /Volumes/Backup Drive";

const VM_STAT_SAMPLE = `Mach Virtual Memory Statistics: (page size of 16384 bytes)
Pages free:                                     9825.
Pages active:                                 278997.
Pages inactive:                               273912.
Pages speculative:                              4804.
Pages throttled:                                   0.
Pages wired down:                             128397.
Pages purgeable:                                8581.
"Translation faults":                      447511726.
Pages copy-on-write:                        25309850.
Pages zero filled:                         188268950.
Pages reactivated:                          57245314.
Pages purged:                                9161908.
File-backed pages:                            176677.
Anonymous pages:                              381036.
Pages stored in compressor:                  1098962.
Pages occupied by compressor:                 315851.
Decompressions:                             43483181.
Compressions:                               53626719.
Pageins:                                    29075002.
Pageouts:                                     181491.
Swapins:                                      567173.
Swapouts:                                     900523.
`;

const MEMSIZE_SAMPLE = "17179869184\n";

const SWAP_SAMPLE = "total = 3072.00M  used = 2507.06M  free = 564.94M  (encrypted)\n";
const SWAP_GIGABYTE_SAMPLE = "total = 4096.00M  used = 2.46G  free = 1.54G  (encrypted)\n";
const SWAP_KILOBYTE_SAMPLE = "total = 0.00M  used = 512.00K  free = 0.00M  (encrypted)\n";

const MEMORY_PRESSURE_SAMPLE = `The system has 17179869184 (1048576 pages with a page size of 16384).

Stats:
Pages free: 7655
Pages purgeable: 6214
Pages purged: 9221612

Swap I/O:
Swapins: 581668
Swapouts: 900523

Page Q counts:
Pages active: 257097
Pages inactive: 255885
Pages speculative: 908
Pages throttled: 0
Pages wired down: 121659

Compressor Stats:
Pages used by compressor: 368519
Pages decompressed: 44198824
Pages compressed: 54597132

File I/O:
Pageins: 29247247
Pageouts: 182942

System-wide memory free percentage: 51%
`;

const PAGE = 16384;
const REAL_VM = parseVmStat(VM_STAT_SAMPLE);
const REAL_MEMSIZE = parseMemTotal(MEMSIZE_SAMPLE);
const REAL_SWAP = parseSwapUsage(SWAP_SAMPLE);

function figuresFrom(vmStat) {
  return memoryFigures({ vmStat, memsize: REAL_MEMSIZE, swapUsedBytes: REAL_SWAP });
}

const REAL_FIGURES = figuresFrom(REAL_VM);

const VM_KEY = "/usr/bin/vm_stat";
const MEM_KEY = "/usr/sbin/sysctl -n hw.memsize";
const SWAP_KEY = "/usr/sbin/sysctl -n vm.swapusage";
const PRESSURE_KEY = "/usr/bin/memory_pressure";
const DF_KEY = "/bin/df -k -l";

const COMMAND_KEYS = [VM_KEY, MEM_KEY, SWAP_KEY, PRESSURE_KEY, DF_KEY];

function dfWith(...rows) {
  return `${DF_HEADER}\n${rows.join("\n")}\n`;
}

function volumeRow({ mount = "/", blocks = 239362496, used = 16226832, available = 21582492, capacity = 43 } = {}) {
  return `/dev/disk3s1s1   ${blocks}  ${used}  ${available}    ${capacity}%  458732 215824920    0%   ${mount}`;
}

function rootRow(capacity) {
  return volumeRow({ capacity });
}

const CONTAINER_FREE_PERCENT = (21582492 * 100) / 239362496;

function okResults() {
  return {
    [VM_KEY]: { code: 0, stdout: VM_STAT_SAMPLE, stderr: "" },
    [MEM_KEY]: { code: 0, stdout: MEMSIZE_SAMPLE, stderr: "" },
    [SWAP_KEY]: { code: 0, stdout: SWAP_SAMPLE, stderr: "" },
    [PRESSURE_KEY]: { code: 0, stdout: MEMORY_PRESSURE_SAMPLE, stderr: "" },
    [DF_KEY]: { code: 0, stdout: DF_SAMPLE, stderr: "" },
  };
}

function stubRun(results) {
  const calls = [];
  const run = async (command, args) => {
    const key = [command, ...args].join(" ");
    calls.push(key);
    return results[key];
  };
  return { run, calls };
}

test("parseDf keeps only / and /Volumes/ rows and drops /System/Volumes/* on the recorded sample", () => {
  const disks = parseDf(DF_SAMPLE);
  assert.deepEqual(disks, [
    {
      name: "Macintosh HD",
      mount: "/",
      totalBytes: 239362496 * 1024,
      usedBytes: (239362496 - 21582492) * 1024,
      freeBytes: 21582492 * 1024,
      percentFree: CONTAINER_FREE_PERCENT,
      lowSpace: true,
    },
  ]);
});

test("parseDf takes percentFree from Available over the 1024-blocks column, not from Capacity (APFS)", () => {
  const [root] = parseDf(DF_SAMPLE);
  assert.equal(root.percentFree, CONTAINER_FREE_PERCENT);
  assert.notEqual(root.percentFree, 100 - 43);
  assert.ok(Math.abs(root.percentFree - 9.0175) < 0.001);
});

test("parseDf reports the container's low free space when / looks fine by Capacity and Data is at 90%", () => {
  const dataRow = "/dev/disk3s5     239362496 176568968  21582492    90% 2453726 215824920    1%   /System/Volumes/Data";
  const [root] = parseDf(dfWith(rootRow(43), dataRow));
  assert.equal(root.mount, "/");
  assert.equal(root.lowSpace, true);
  assert.equal(root.percentFree, CONTAINER_FREE_PERCENT);
});

test("parseDf reads a row whose filesystem name wraps onto its own line", () => {
  assert.deepEqual(parseDf(DF_WRAPPED), parseDf(dfWith(rootRow(43))));
});

test("parseDf returns a second /Volumes/ row named by its last segment (synthetic row)", () => {
  const disks = parseDf(dfWith(rootRow(43), BACKUP_ROW));
  assert.equal(disks.length, 2);
  assert.deepEqual(disks[1], {
    name: "Backup Drive",
    mount: "/Volumes/Backup Drive",
    totalBytes: 976490576 * 1024,
    usedBytes: 488245288 * 1024,
    freeBytes: 488245288 * 1024,
    percentFree: 50,
    lowSpace: false,
  });
});

test("parseDf drops /private/var/vm and other non-user mounts", () => {
  const disks = parseDf(dfWith(rootRow(43), "/dev/disk5s1  100  50  50  50%  1 1 0%   /private/var/vm"));
  assert.deepEqual(disks.map((d) => d.mount), ["/"]);
});

test("parseDf rejects header-only output", () => {
  assert.throws(() => parseDf(`${DF_HEADER}\n`), /no data rows after the header/);
});

test("parseDf rejects output without the Filesystem header", () => {
  assert.throws(() => parseDf(rootRow(43)), /missing Filesystem header/);
});

test("parseDf rejects output with no root volume", () => {
  assert.throws(() => parseDf(dfWith(BACKUP_ROW)), /no root volume/);
});

test("parseDf rejects a row it cannot read", () => {
  assert.throws(() => parseDf(dfWith(rootRow(43), "garbage line")), /cannot read row "garbage line"/);
});

test("parseDf rejects a capacity above 100", () => {
  assert.throws(() => parseDf(dfWith(rootRow(143))), /capacity 143%/);
});

test("lowSpace is true at exactly 10 percent free and false just above it", () => {
  const [atBoundary] = parseDf(dfWith(volumeRow({ blocks: 1000, available: 100 })));
  assert.equal(atBoundary.percentFree, 10);
  assert.equal(atBoundary.lowSpace, true);
  const [above] = parseDf(dfWith(volumeRow({ blocks: 1000, available: 101 })));
  assert.equal(above.percentFree, 10.1);
  assert.equal(above.lowSpace, false);
});

test("parseDf rejects Available larger than the container size", () => {
  assert.throws(() => parseDf(dfWith(volumeRow({ blocks: 1000, available: 1001 }))), /available out of range on \//);
});

const HUGE_DIGITS = "9".repeat(400);

test("parseDf rejects a 400-digit 1024-blocks value instead of reading Infinity", () => {
  assert.throws(
    () => parseDf(dfWith(volumeRow({ blocks: HUGE_DIGITS }))),
    /unexpected df -k -l output: 1024-blocks is out of range on \//,
  );
});

test("parseDf rejects a 400-digit Available value instead of reading Infinity", () => {
  assert.throws(
    () => parseDf(dfWith(volumeRow({ available: HUGE_DIGITS }))),
    /unexpected df -k -l output: Available is out of range on \//,
  );
});

test("parseDf rejects a 1024-blocks value whose byte size is not a safe integer", () => {
  const big = String(2 ** 50);
  assert.throws(() => parseDf(dfWith(volumeRow({ blocks: big, available: big }))), /1024-blocks is out of range on \//);
});

test("parseVmStat rejects a 400-digit page count instead of reading Infinity", () => {
  const huge = VM_STAT_SAMPLE.replace(/^Pages free:.*$/m, `Pages free: ${HUGE_DIGITS}.`);
  assert.throws(() => parseVmStat(huge), /unexpected vm_stat output: "Pages free" is out of range/);
});

test("parseVmStat rejects a 400-digit page size", () => {
  const huge = VM_STAT_SAMPLE.replace("16384 bytes", `${HUGE_DIGITS} bytes`);
  assert.throws(() => parseVmStat(huge), /unexpected vm_stat output: page size must be a positive integer/);
});

test("THRESHOLDS holds the pressure bands and the low-space line", () => {
  assert.deepEqual(THRESHOLDS, { pressure: { high: 85, critical: 95 }, lowSpaceFreePercent: 10 });
});

test("parseVmStat reads the page size, the anonymous pages, and every count the memory figures use", () => {
  assert.deepEqual(REAL_VM, {
    pageSize: 16384,
    free: 9825,
    speculative: 4804,
    active: 278997,
    inactive: 273912,
    wiredDown: 128397,
    compressor: 315851,
    fileBacked: 176677,
    anonymous: 381036,
  });
});

test("parseVmStat returns anonymous null when this vm_stat has no Anonymous pages line", () => {
  const without = VM_STAT_SAMPLE.replace(/^Anonymous pages:.*\n/m, "");
  assert.equal(parseVmStat(without).anonymous, null);
});

test("parseVmStat names the missing Pages line", () => {
  const without = VM_STAT_SAMPLE.replace(/^Pages wired down:.*\n/m, "");
  assert.throws(() => parseVmStat(without), /missing "Pages wired down"/);
});

test("parseVmStat names a missing File-backed pages line", () => {
  const without = VM_STAT_SAMPLE.replace(/^File-backed pages:.*\n/m, "");
  assert.throws(() => parseVmStat(without), /missing "File-backed pages"/);
});

test("parseVmStat rejects output without a page size", () => {
  const bad = VM_STAT_SAMPLE.replace("(page size of 16384 bytes)", "");
  assert.throws(() => parseVmStat(bad), /missing page size/);
});

test("parseVmStat keeps a page size other than 16384", () => {
  const intel = VM_STAT_SAMPLE.replace("page size of 16384 bytes", "page size of 4096 bytes");
  assert.equal(parseVmStat(intel).pageSize, 4096);
});

test("parseVmStat rejects a page size of 0 instead of returning zero memory figures", () => {
  const zero = VM_STAT_SAMPLE.replace("page size of 16384 bytes", "page size of 0 bytes");
  assert.throws(() => parseVmStat(zero), /unexpected vm_stat output: page size must be a positive integer/);
});

test("parseMemTotal returns the byte count from sysctl", () => {
  assert.equal(REAL_MEMSIZE, 17179869184);
  assert.equal(parseMemTotal("8589934592"), 8589934592);
});

test("parseMemTotal rejects anything that is not a positive integer", () => {
  assert.throws(() => parseMemTotal(""), /unexpected sysctl -n hw.memsize output/);
  assert.throws(() => parseMemTotal("0\n"), /unexpected sysctl -n hw.memsize output/);
  assert.throws(() => parseMemTotal("1.5e10\n"), /unexpected sysctl -n hw.memsize output/);
});

test("parseSwapUsage reads the used value in M from this Mac's vm.swapusage", () => {
  assert.equal(REAL_SWAP, Math.round(2507.06 * 1024 ** 2));
});

test("parseSwapUsage reads the used value in G", () => {
  assert.equal(parseSwapUsage(SWAP_GIGABYTE_SAMPLE), Math.round(2.46 * 1024 ** 3));
});

test("parseSwapUsage reads the used value in K", () => {
  assert.equal(parseSwapUsage(SWAP_KILOBYTE_SAMPLE), 512 * 1024);
});

test("parseSwapUsage reads a zero used value as 0", () => {
  assert.equal(parseSwapUsage("total = 0.00M  used = 0.00M  free = 0.00M  (encrypted)\n"), 0);
});

test("parseSwapUsage rejects a 400-digit used value instead of reading Infinity", () => {
  assert.throws(
    () => parseSwapUsage(`total = 3072.00M  used = ${HUGE_DIGITS}M  free = 0.00M\n`),
    /unexpected sysctl -n vm.swapusage output: used value is out of range/,
  );
});

test("parseSwapUsage rejects a used value whose byte count after the unit is not a safe integer", () => {
  assert.throws(
    () => parseSwapUsage("total = 0.00M  used = 9999999999G  free = 0.00M\n"),
    /unexpected sysctl -n vm.swapusage output: used value is out of range/,
  );
});

test("parseSwapUsage rejects output without a used value", () => {
  assert.throws(() => parseSwapUsage("garbage\n"), /unexpected sysctl -n vm.swapusage output: "garbage"/);
});

test("memoryFigures App memory is the anonymous pages times the page size", () => {
  assert.equal(REAL_FIGURES.appBytes, 381036 * PAGE);
});

test("memoryFigures App memory falls back to active + inactive + speculative - file-backed when there is no Anonymous pages line", () => {
  const noAnon = parseVmStat(VM_STAT_SAMPLE.replace(/^Anonymous pages:.*\n/m, ""));
  assert.equal(figuresFrom(noAnon).appBytes, (278997 + 273912 + 4804 - 176677) * PAGE);
});

test("memoryFigures rejects a derived App memory that is negative, naming vm_stat", () => {
  const noAnon = { ...REAL_VM, anonymous: null, active: 100, inactive: 100, speculative: 0, fileBacked: 250 };
  assert.throws(() => figuresFrom(noAnon), /unexpected vm_stat output: App memory is negative/);
});

test("sample rejects with the vm_stat message when the derived App memory is negative", async () => {
  const negativeVm = VM_STAT_SAMPLE.replace(/^Anonymous pages:.*\n/m, "")
    .replace(/^Pages active:.*$/m, "Pages active: 0.")
    .replace(/^Pages inactive:.*$/m, "Pages inactive: 0.")
    .replace(/^Pages speculative:.*$/m, "Pages speculative: 0.")
    .replace(/^File-backed pages:.*$/m, "File-backed pages: 250.");
  const results = okResults();
  results[VM_KEY] = { code: 0, stdout: negativeVm, stderr: "" };
  await assert.rejects(sample(stubRun(results).run), /unexpected vm_stat output: App memory is negative/);
});

test("memoryFigures maps vm_stat pages and swap to the memory figures in bytes", () => {
  assert.deepEqual(REAL_FIGURES, {
    totalBytes: 17179869184,
    usedBytes: (381036 + 128397 + 315851) * PAGE,
    appBytes: 381036 * PAGE,
    wiredBytes: 128397 * PAGE,
    compressedBytes: 315851 * PAGE,
    cachedBytes: 176677 * PAGE,
    freeBytes: (9825 + 4804) * PAGE,
    swapUsedBytes: REAL_SWAP,
  });
});

test("memoryFigures rejects free memory above total memory", () => {
  const freeTooBig = { ...REAL_VM, free: 2_000_000 };
  assert.throws(() => figuresFrom(freeTooBig), /unexpected memory figures: free memory exceeds total memory/);
});

test("memoryFigures rejects cached memory above total memory", () => {
  const cachedTooBig = { ...REAL_VM, fileBacked: 2_000_000 };
  assert.throws(() => figuresFrom(cachedTooBig), /unexpected memory figures: cached memory exceeds total memory/);
});

test("memoryFigures maps every field from vm_stat at page size 4096", () => {
  const intel = parseVmStat(VM_STAT_SAMPLE.replace("16384 bytes", "4096 bytes"));
  assert.deepEqual(figuresFrom(intel), {
    totalBytes: 17179869184,
    usedBytes: (381036 + 128397 + 315851) * 4096,
    appBytes: 381036 * 4096,
    wiredBytes: 128397 * 4096,
    compressedBytes: 315851 * 4096,
    cachedBytes: 176677 * 4096,
    freeBytes: (9825 + 4804) * 4096,
    swapUsedBytes: REAL_SWAP,
  });
});

test("memoryFigures rejects used memory that exceeds total memory", () => {
  const tiny = { ...REAL_VM, wiredDown: 10_000_000 };
  assert.throws(() => figuresFrom(tiny), /unexpected memory figures: used memory exceeds total memory/);
});

test("parseMemoryPressure reads the system-wide free percentage", () => {
  assert.equal(parseMemoryPressure(MEMORY_PRESSURE_SAMPLE), 51);
});

test("parseMemoryPressure returns null when the line is missing", () => {
  assert.equal(parseMemoryPressure("Pages free: 7655\n"), null);
});

test("pressureLevel is ok below 85", () => {
  assert.equal(pressureLevel(0), "ok");
  assert.equal(pressureLevel(84.99), "ok");
});

test("pressureLevel is high from 85 up to under 95, with 85 exact", () => {
  assert.equal(pressureLevel(85), "high");
  assert.equal(pressureLevel(94.99), "high");
});

test("pressureLevel is critical from 95 up, with 95 exact", () => {
  assert.equal(pressureLevel(95), "critical");
  assert.equal(pressureLevel(100), "critical");
});

test("pressureLevel rejects a non-finite value instead of returning ok", () => {
  assert.throws(() => pressureLevel(Number.NaN), /unexpected percentUsed/);
});

test("pressure.percent is 100 minus memory_pressure's free percentage (51% free gives 49)", () => {
  assert.deepEqual(resolvePressure(REAL_FIGURES, MEMORY_PRESSURE_SAMPLE), { level: "ok", source: "memory_pressure", percent: 49 });
  const tight = MEMORY_PRESSURE_SAMPLE.replace("51%", "4%");
  assert.deepEqual(resolvePressure(REAL_FIGURES, tight), { level: "critical", source: "memory_pressure", percent: 96 });
});

test("resolvePressure derives percent as used / total x 100, unrounded, when memory_pressure is unparseable", () => {
  const percent = (REAL_FIGURES.usedBytes / REAL_FIGURES.totalBytes) * 100;
  assert.deepEqual(resolvePressure(REAL_FIGURES, "garbage"), {
    level: "ok",
    source: "derived",
    percent,
    reason: "unparseable output",
  });
  assert.notEqual(percent, Math.round(percent));
});

test("resolvePressure reports the failure reason it is given when memory_pressure did not run", () => {
  const percent = (REAL_FIGURES.usedBytes / REAL_FIGURES.totalBytes) * 100;
  assert.deepEqual(resolvePressure(REAL_FIGURES, null, "memory_pressure exited 1"), {
    level: "ok",
    source: "derived",
    percent,
    reason: "memory_pressure exited 1",
  });
});

test("a memory_pressure free percentage above 100 is ignored and the derived level is used", () => {
  assert.equal(parseMemoryPressure("System-wide memory free percentage: 101%"), null);
  assert.deepEqual(resolvePressure(REAL_FIGURES, "System-wide memory free percentage: 101%"), {
    level: "ok",
    source: "derived",
    percent: (REAL_FIGURES.usedBytes / REAL_FIGURES.totalBytes) * 100,
    reason: "unparseable output",
  });
});

test("a derived level above 85% used is high, and the memory_pressure line is not needed", () => {
  const busy = figuresFrom({ ...REAL_VM, anonymous: 500_000, wiredDown: 300_000, compressor: 143_718 });
  const percent = (busy.usedBytes / busy.totalBytes) * 100;
  assert.ok(percent > 85 && percent < 95);
  assert.deepEqual(resolvePressure(busy, null), { level: "high", source: "derived", percent, reason: "unparseable output" });
  assert.deepEqual(resolvePressure(busy, "garbage"), { level: "high", source: "derived", percent, reason: "unparseable output" });
});

test("sample combines the commands into memory, disks, and takenAt", async () => {
  const { run, calls } = stubRun(okResults());
  const before = Date.now();
  const reading = await sample(run);
  const after = Date.now();

  assert.deepEqual(calls, COMMAND_KEYS);
  assert.deepEqual(reading.memory, { ...REAL_FIGURES, pressure: { level: "ok", source: "memory_pressure", percent: 49 } });
  assert.deepEqual(reading.disks.map((d) => d.mount), ["/"]);
  assert.ok(reading.takenAt >= before && reading.takenAt <= after);
});

const LABELED_KEYS = [
  [VM_KEY, "vm_stat"],
  [MEM_KEY, "sysctl -n hw.memsize"],
  [SWAP_KEY, "sysctl -n vm.swapusage"],
  [DF_KEY, "df -k -l"],
];

for (const [key, label] of LABELED_KEYS) {
  test(`sample rejects and names "${label}" when it exits 1`, async () => {
    const results = okResults();
    results[key] = { code: 1, stdout: "", stderr: "boom" };
    await assert.rejects(sample(stubRun(results).run), (err) => {
      assert.equal(err.message, `${label} exited with code 1: boom`);
      return true;
    });
  });
}

test("sample falls back to the derived level when memory_pressure exits non-zero", async () => {
  const results = okResults();
  results[PRESSURE_KEY] = { code: 1, stdout: "", stderr: "boom" };
  const reading = await sample(stubRun(results).run);
  const usedPercent = (825284 * 16384 / 17179869184) * 100;
  assert.deepEqual(reading.memory.pressure, {
    level: "ok",
    source: "derived",
    percent: usedPercent,
    reason: "memory_pressure exited 1",
  });
  assert.deepEqual(reading.disks.map((d) => d.mount), ["/"]);
});

test("sample falls back to the derived level when memory_pressure cannot be started", async () => {
  const base = stubRun(okResults()).run;
  const run = async (command, args) => {
    if (command === PRESSURE_KEY) throw new Error("spawn failed");
    return base(command, args);
  };
  const reading = await sample(run);
  assert.equal(reading.memory.pressure.source, "derived");
  assert.equal(reading.memory.pressure.reason, "memory_pressure could not run");
});

test("sample rejects with the page-size message and returns no figures when vm_stat reports page size 0", async () => {
  const results = okResults();
  results[VM_KEY] = { code: 0, stdout: VM_STAT_SAMPLE.replace("16384 bytes", "0 bytes"), stderr: "" };
  await assert.rejects(sample(stubRun(results).run), /unexpected vm_stat output: page size must be a positive integer/);
});

test("sample runs every tool by absolute path, never by a PATH lookup", async () => {
  const stub = stubRun(okResults());
  await sample(stub.run);
  assert.deepEqual(stub.calls.map((key) => key.split(" ")[0]).sort(), [
    "/bin/df",
    "/usr/bin/memory_pressure",
    "/usr/bin/vm_stat",
    "/usr/sbin/sysctl",
    "/usr/sbin/sysctl",
  ]);
});

test("sample still rejects with the command name when df cannot be started", async () => {
  const run = async (command, args) => {
    if (command === "/bin/df") throw new Error("spawn failed");
    return okResults()[[command, ...args].join(" ")];
  };
  await assert.rejects(sample(run), /df -k -l could not run: spawn failed/);
});

test("sample rejects with the parser's message when vm_stat output is unexpected", async () => {
  const results = okResults();
  results[VM_KEY] = { code: 0, stdout: "garbage", stderr: "" };
  await assert.rejects(sample(stubRun(results).run), /unexpected vm_stat output/);
});

test("sample rejects with the parser's message when swap output is unexpected", async () => {
  const results = okResults();
  results[SWAP_KEY] = { code: 0, stdout: "garbage\n", stderr: "" };
  await assert.rejects(sample(stubRun(results).run), /unexpected sysctl -n vm.swapusage output/);
});

test("sample rejects with the parser's message when df output is unexpected", async () => {
  const results = okResults();
  results[DF_KEY] = { code: 0, stdout: `${DF_HEADER}\n`, stderr: "" };
  await assert.rejects(sample(stubRun(results).run), /unexpected df -k -l output/);
});

test("sample rejects and names the command when run itself throws", async () => {
  const run = async (command, args) => {
    if (command === "/usr/sbin/sysctl") throw new Error("spawn failed");
    return okResults()[[command, ...args].join(" ")];
  };
  await assert.rejects(sample(run), /sysctl -n hw.memsize could not run: spawn failed/);
});
