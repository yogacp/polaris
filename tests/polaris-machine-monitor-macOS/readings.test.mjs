import { test } from "node:test";
import assert from "node:assert/strict";
import {
  THRESHOLDS,
  memoryFigures,
  parseDf,
  parseMemTotal,
  parseMemoryPressure,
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

const REAL_VM = parseVmStat(VM_STAT_SAMPLE);
const REAL_MEMSIZE = parseMemTotal(MEMSIZE_SAMPLE);
const REAL_FIGURES = memoryFigures({ vmStat: REAL_VM, memsize: REAL_MEMSIZE });

const VM_KEY = "/usr/bin/vm_stat";
const MEM_KEY = "/usr/sbin/sysctl -n hw.memsize";
const PRESSURE_KEY = "/usr/bin/memory_pressure";
const DF_KEY = "/bin/df -k -l";

const COMMAND_KEYS = [VM_KEY, MEM_KEY, PRESSURE_KEY, DF_KEY];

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

test("THRESHOLDS holds the pressure bands and the low-space line", () => {
  assert.deepEqual(THRESHOLDS, { pressure: { high: 85, critical: 95 }, lowSpaceFreePercent: 10 });
});

test("parseVmStat reads the page size and every count the memory figures use", () => {
  assert.deepEqual(REAL_VM, {
    pageSize: 16384,
    free: 9825,
    speculative: 4804,
    active: 278997,
    inactive: 273912,
    wiredDown: 128397,
    compressor: 315851,
    fileBacked: 176677,
  });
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

test("parseMemTotal returns the byte count from sysctl", () => {
  assert.equal(REAL_MEMSIZE, 17179869184);
  assert.equal(parseMemTotal("8589934592"), 8589934592);
});

test("parseMemTotal rejects anything that is not a positive integer", () => {
  assert.throws(() => parseMemTotal(""), /unexpected sysctl -n hw.memsize output/);
  assert.throws(() => parseMemTotal("0\n"), /unexpected sysctl -n hw.memsize output/);
  assert.throws(() => parseMemTotal("1.5e10\n"), /unexpected sysctl -n hw.memsize output/);
});

test("memoryFigures maps vm_stat pages to the donut breakdown in bytes", () => {
  const page = 16384;
  assert.deepEqual(REAL_FIGURES, {
    totalBytes: 17179869184,
    wiredBytes: 128397 * page,
    activeBytes: 278997 * page,
    compressedBytes: 315851 * page,
    cachedBytes: 176677 * page,
    freeBytes: (9825 + 4804) * page,
    inUseBytes: (128397 + 278997 + 315851) * page,
  });
});

test("memoryFigures in use is wired + active + compressed, not total minus free", () => {
  const { inUseBytes, totalBytes, freeBytes } = REAL_FIGURES;
  assert.equal(inUseBytes, REAL_FIGURES.wiredBytes + REAL_FIGURES.activeBytes + REAL_FIGURES.compressedBytes);
  assert.notEqual(inUseBytes, totalBytes - freeBytes);
});

test("memoryFigures uses the page size from vm_stat", () => {
  const intel = parseVmStat(VM_STAT_SAMPLE.replace("16384 bytes", "4096 bytes"));
  const figures = memoryFigures({ vmStat: intel, memsize: REAL_MEMSIZE });
  assert.equal(figures.freeBytes, (9825 + 4804) * 4096);
});

test("memoryFigures rejects in-use pages that exceed total memory", () => {
  const tiny = { ...REAL_VM, wiredDown: 10_000_000 };
  assert.throws(() => memoryFigures({ vmStat: tiny, memsize: REAL_MEMSIZE }), /in-use pages exceed total memory/);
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

test("resolvePressure uses memory_pressure's free percentage and reports source memory_pressure", () => {
  assert.deepEqual(resolvePressure(REAL_FIGURES, MEMORY_PRESSURE_SAMPLE), { level: "ok", source: "memory_pressure" });
  const tight = MEMORY_PRESSURE_SAMPLE.replace("51%", "4%");
  assert.deepEqual(resolvePressure(REAL_FIGURES, tight), { level: "critical", source: "memory_pressure" });
});

test("resolvePressure derives from inUse / total and reports source derived when memory_pressure is unparseable", () => {
  const expected = (REAL_FIGURES.inUseBytes / REAL_FIGURES.totalBytes) * 100;
  assert.equal(pressureLevel(expected), "ok");
  assert.deepEqual(resolvePressure(REAL_FIGURES, "garbage"), { level: "ok", source: "derived" });
});

test("a memory_pressure free percentage above 100 is ignored and the derived level is used", () => {
  assert.equal(parseMemoryPressure("System-wide memory free percentage: 101%"), null);
  assert.deepEqual(resolvePressure(REAL_FIGURES, "System-wide memory free percentage: 101%"), { level: "ok", source: "derived" });
});

test("a derived level above 85% in use is high, and the memory_pressure line is not needed", () => {
  const busyVm = { ...REAL_VM, wiredDown: 300_000, active: 500_000, compressor: 143_718 };
  const busy = memoryFigures({ vmStat: busyVm, memsize: REAL_MEMSIZE });
  const percentUsed = (busy.inUseBytes / busy.totalBytes) * 100;
  assert.ok(percentUsed > 85 && percentUsed < 95);
  assert.deepEqual(resolvePressure(busy, null), { level: "high", source: "derived" });
  assert.deepEqual(resolvePressure(busy, "garbage"), { level: "high", source: "derived" });
});

test("sample combines the commands into memory, disks, and takenAt", async () => {
  const { run, calls } = stubRun(okResults());
  const before = Date.now();
  const reading = await sample(run);
  const after = Date.now();

  assert.deepEqual(calls, COMMAND_KEYS);
  assert.deepEqual(reading.memory, { ...REAL_FIGURES, pressure: { level: "ok", source: "memory_pressure" } });
  assert.deepEqual(reading.disks.map((d) => d.mount), ["/"]);
  assert.ok(reading.takenAt >= before && reading.takenAt <= after);
});

const LABELED_KEYS = [
  [VM_KEY, "vm_stat"],
  [MEM_KEY, "sysctl -n hw.memsize"],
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
  assert.deepEqual(reading.memory.pressure, { level: "ok", source: "derived" });
  assert.deepEqual(reading.disks.map((d) => d.mount), ["/"]);
});

test("sample falls back to the derived level when memory_pressure cannot be started", async () => {
  const base = stubRun(okResults()).run;
  const run = async (command, args) => {
    if (command === PRESSURE_KEY) throw new Error("spawn failed");
    return base(command, args);
  };
  const reading = await sample(run);
  assert.deepEqual(reading.memory.pressure, { level: "ok", source: "derived" });
});

test("sample runs every tool by absolute path, never by a PATH lookup", async () => {
  const stub = stubRun(okResults());
  await sample(stub.run);
  assert.deepEqual(stub.calls.map((key) => key.split(" ")[0]).sort(), ["/bin/df", "/usr/bin/memory_pressure", "/usr/bin/vm_stat", "/usr/sbin/sysctl"]);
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
