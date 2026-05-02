/**
 * RootTool — Pro-Only Root/Kernel Operations
 * 
 * This tool is ONLY active when layer4_root === true (device is rooted).
 * It wraps `su -c "command"` for kernel-level operations like:
 * - CPU governor control
 * - GPU clock control
 * - Thermal limit editing
 * - /system partition writes
 * 
 * Contains safety guardrails to prevent catastrophic commands.
 */

import NukkyAdb from '../../modules/NativeAdb';
import { PrivilegeManager } from '../engine/PrivilegeManager';

// Commands that should NEVER be executed, even with root
const BLOCKED_PATTERNS = [
  /rm\s+-rf\s+\/(?!sdcard|data\/data)/,  // rm -rf / (except user data paths)
  /dd\s+if=.*of=\/dev/,                   // dd to block devices
  /mkfs/,                                 // formatting filesystems
  /flash_image/,                          // flashing partitions
  /flash\s+/,                             // any flash command
  /format\s+/,                            // formatting
  /wipe/,                                 // wiping
  /erase/,                                // erasing
  /reboot\s+bootloader/,                  // bootloader mode (dangerous without guidance)
  /fastboot/,                             // fastboot from shell
];

export const RootToolSchema = {
  type: "function",
  function: {
    name: "execute_root_command",
    description: "Execute a privileged root command via su. ONLY available when the device is rooted (Pro tier). Use for: CPU governor, GPU clocks, thermal limits, /system edits, iptables. WARNING: These modify kernel-level settings. Always explain consequences to the user first.",
    parameters: {
      type: "object",
      properties: {
        command: {
          type: "string",
          description: "The command to execute with root privileges (will be wrapped in su -c)"
        },
        purpose: {
          type: "string",
          description: "Human-readable explanation of what this command does and why"
        },
        reversible: {
          type: "boolean",
          description: "Whether this change can be easily reversed"
        },
        revertCommand: {
          type: "string",
          description: "The command to revert this change (if reversible)"
        }
      },
      required: ["command", "purpose"]
    }
  }
};

export const executeRootTool = async (args: any): Promise<string> => {
  // Gate check: Is root actually available?
  const state = PrivilegeManager.getState();
  if (!state.layer4_root) {
    return '🔒 ROOT NOT AVAILABLE. This command requires Nukky Pro (rooted device). ' +
           'The device is not rooted. To unlock root capabilities, use the Laptop Orchestrator ' +
           'to safely root the device with data migration.';
  }

  // Safety check: Block catastrophic commands
  for (const pattern of BLOCKED_PATTERNS) {
    if (pattern.test(args.command)) {
      return `🛑 BLOCKED: The command "${args.command}" matches a safety guardrail pattern. ` +
             `This command could cause irreversible damage. Nukky refuses to execute it.`;
    }
  }

  try {
    // Execute with su
    const wrappedCommand = `su -c "${args.command.replace(/"/g, '\\"')}"`;
    
    console.log(`[RootTool] Executing: ${wrappedCommand}`);
    console.log(`[RootTool] Purpose: ${args.purpose}`);
    
    const result = await NukkyAdb.execute(wrappedCommand, 15000);
    const stdout = result?.stdout?.trim() || '';
    const stderr = result?.stderr?.trim() || '';
    const exitCode = result?.exitCode ?? -1;

    if (exitCode === 0) {
      let response = `✅ ROOT COMMAND EXECUTED SUCCESSFULLY\n`;
      response += `Purpose: ${args.purpose}\n`;
      response += `Command: ${args.command}\n`;
      if (stdout) response += `Output: ${stdout}\n`;
      if (args.reversible && args.revertCommand) {
        response += `Revert: ${args.revertCommand}`;
      }
      return response;
    } else {
      return `❌ Root command failed (exit ${exitCode})\n` +
             `Command: ${args.command}\n` +
             `Error: ${stderr || stdout || 'No output'}`;
    }
  } catch (e: any) {
    return `❌ Root execution error: ${e.message}`;
  }
};
