/**
 * TileToggleTool — Instant Hardware Toggles via `cmd statusbar click-tile`
 * 
 * This is the fastest path for hardware toggles (~50ms, no UI animation).
 * If cmd statusbar fails on the OEM, falls back to Accessibility QS tap.
 */

import NukkyAdb from '../../modules/NativeAdb';
import { DeviceDNA } from '../engine/DeviceDNA';

export const TileToggleToolSchema = {
  type: "function",
  function: {
    name: "toggle_tile",
    description: "Toggle a Quick Settings tile to turn hardware features on/off. Supported tiles: bluetooth, wifi, airplane, flashlight, rotation, dnd, location, hotspot, battery_saver, data_saver. This is the FASTEST method (~50ms, no UI animation).",
    parameters: {
      type: "object",
      properties: {
        tile: {
          type: "string",
          enum: ["bluetooth", "wifi", "airplane", "flashlight", "rotation", "dnd", "location", "hotspot", "battery_saver", "data_saver"],
          description: "The tile to toggle"
        }
      },
      required: ["tile"]
    }
  }
};

export const executeTileToggleTool = async (args: any): Promise<string> => {
  const tileMap = DeviceDNA.getTileMap();
  const tileComponent = tileMap[args.tile];

  if (!tileComponent) {
    return `Unknown tile: "${args.tile}". Available tiles: ${Object.keys(tileMap).join(', ')}`;
  }

  try {
    // Primary path: cmd statusbar click-tile (fastest, ~50ms)
    const result = await NukkyAdb.execute(
      `cmd statusbar click-tile ${tileComponent}`, 
      5000
    );

    const output = result?.stdout?.trim() || result?.stderr?.trim() || '';

    // Check if the command succeeded
    if (result?.exitCode === 0 || (!output.includes('Error') && !output.includes('not found'))) {
      return `✅ Toggled ${args.tile} via Quick Settings tile (instant, no UI animation)`;
    }

    // If cmd statusbar failed, try the expand → collapse hack
    console.log(`[TileToggle] cmd statusbar click-tile failed for ${args.tile}, trying panel expand method...`);
    
    // Expand QS panel, wait briefly, then collapse
    // Some OEMs need the panel visible for click-tile to work
    await NukkyAdb.execute('cmd statusbar expand-settings', 2000);
    await new Promise(r => setTimeout(() => r(null), 500));
    const retryResult = await NukkyAdb.execute(`cmd statusbar click-tile ${tileComponent}`, 3000);
    await NukkyAdb.execute('cmd statusbar collapse', 2000);

    if (retryResult?.exitCode === 0) {
      return `✅ Toggled ${args.tile} via Quick Settings panel (with expand/collapse)`;
    }

    return `⚠️ cmd statusbar click-tile failed for ${args.tile}. Output: "${output}". The Worker should fall back to Accessibility QS tap method.`;

  } catch (e: any) {
    return `❌ Tile toggle error for ${args.tile}: ${e.message}. Fall back to Accessibility.`;
  }
};
