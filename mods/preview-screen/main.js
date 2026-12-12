import { View, div } from "gpui-kit";

// Holds the frames the Preview writes (preview): Herdr refreshes images
// in folders that are mods, and a write inside the Preview's own folder would
// reload it. It shows nothing.
export default class PreviewScreen extends View {
  render() {
    return div();
  }
}
