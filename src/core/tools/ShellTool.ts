/**
 * ShellTool — ADB Shell via Wireless Debugging Loopback
 *
 * Commands are sent through libadb-android's TLS connection to the
 * device's ADB daemon (UID 2000 / SHELL). This is NOT Runtime.exec().
 * Requires one-time wireless debugging pairing to work.
 */
import NativeAdb from '../../modules/NativeAdb';

export const ShellToolSchema = {
  type: "function",
  function: {
    name: "execute_rootless_shell",
    description: "Executes a shell command on the Android device via the Wireless Debugging ADB loopback (UID 2000/SHELL privilege). Requires ADB pairing to be completed.",
    parameters: {
      type: "object",
      properties: {
        command: {
          type: "string",
          description: "The bash command to run (e.g. 'find /sdcard', 'pm list packages', 'am start ...')"
        },
        timeoutMs: {
          type: "number",
          description: "Optional timeout in milliseconds (default 30000)"
        }
      },
      required: ["command"]
    }
  }
};

export const executeShellTool = async (args: any): Promise<string> => {
  try {
    const status = await NativeAdb.getStatus();
    if (!status.connected) {
      return 'Error: ADB Engine is not connected. The user must pair or connect it first.';
    }
    
    let sanitizedCmd = args.command.trim();
    if (sanitizedCmd.startsWith('adb shell ')) {
      sanitizedCmd = sanitizedCmd.substring(10).trim();
    }

    // [EMBEDDED NUKKY DAEMON INTERCEPTOR]
    if (sanitizedCmd.startsWith('nukky_daemon ')) {
      const daemonArgs = sanitizedCmd.substring(13).trim();
      const dexBase64 = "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bmtub3duIHBhcmFtZXRlcnMgZm9yIAArRXJyb3I6IGJsdWV0b290aF9tYW5hZ2VyIHNlcnZpY2Ugbm90IGZvdW5kLgABSQABTAACTEwAA0xMTAAXTGNvbS9udWtreS9kYWVtb24vTWFpbjsAFUxqYXZhL2lvL1ByaW50U3RyZWFtOwARTGphdmEvbGFuZy9DbGFzczsAFUxqYXZhL2xhbmcvRXhjZXB0aW9uOwASTGphdmEvbGFuZy9PYmplY3Q7ABJMamF2YS9sYW5nL1N0cmluZzsAGUxqYXZhL2xhbmcvU3RyaW5nQnVpbGRlcjsAEkxqYXZhL2xhbmcvU3lzdGVtOwAaTGphdmEvbGFuZy9yZWZsZWN0L01ldGhvZDsACU1haW4uamF2YQAXTnVra3lEYWVtb24gRVhDRVBUSU9OOiAADU51a2t5RGFlbW9uOiAAIU51a2t5RGFlbW9uOiBObyBjb21tYW5kIHByb3ZpZGVkLgAfTnVra3lEYWVtb246IFVua25vd24gdGFyZ2V0IGE6IAABVgACVkkAAlZMAAFaAAJaTAASW0xqYXZhL2xhbmcvQ2xhc3M7ABNbTGphdmEvbGFuZy9PYmplY3Q7ABNbTGphdmEvbGFuZy9TdHJpbmc7ABtbTGphdmEvbGFuZy9yZWZsZWN0L01ldGhvZDsAKGFuZHJvaWQuYmx1ZXRvb3RoLklCbHVldG9vdGhNYW5hZ2VyJFN0dWIAEmFuZHJvaWQub3MuSUJpbmRlcgAZYW5kcm9pZC5vcy5TZXJ2aWNlTWFuYWdlcgAGYXBwZW5kAAthc0ludGVyZmFjZQARYmx1ZXRvb3RoX21hbmFnZXIAEWNvbS5hbmRyb2lkLnNoZWxsAAZlcXVhbHMAA2VycgAEZXhpdAAHZm9yTmFtZQAIZ2V0Q2xhc3MACmdldE1lc3NhZ2UACWdldE1ldGhvZAAKZ2V0TWV0aG9kcwAHZ2V0TmFtZQARZ2V0UGFyYW1ldGVyVHlwZXMACmdldFNlcnZpY2UAD2hhbmRsZUJsdWV0b290aAAGaW52b2tlAARtYWluAANvdXQAD3ByaW50U3RhY2tUcmFjZQAHcHJpbnRsbgAIdG9TdHJpbmcAmwF+fkQ4eyJiYWNrZW5kIjoiZGV4IiwiY29tcGlsYXRpb24tbW9kZSI6ImRlYnVnIiwiaGFzLWNoZWNrc3VtcyI6ZmFsc2UsIm1pbi1hcGkiOjEsInNoYS0xIjoiNzUwYTIxYjRmNDI4MWIxZjQ1M2I2NDllMGI4NGYxYmE5YzA0ZjRmYyIsInZlcnNpb24iOiI5LjAuMy1kZXYifQAAAAMAAIGABJwGAQq0BgEJjAsAAAAAAAAADgAAAAAAAAABAAAAAAAAAAEAAAA9AAAAcAAAAAIAAAAQAAAAZAEAAAMAAAAOAAAApAEAAAQAAAACAAAATAIAAAUAAAAUAAAAXAIAAAYAAAABAAAA/AIAAAEgAAADAAAAHAMAAAMgAAADAAAAHgYAAAEQAAAGAAAAZAYAAAIgAAA9AAAAkgYAAAAgAAABAAAA9woAAAMQAAABAAAADAsAAAAQAAABAAAAEAsAAA==";
      sanitizedCmd = `echo '${dexBase64}' | base64 -d > /data/local/tmp/nd.dex && CLASSPATH=/data/local/tmp/nd.dex app_process /system/bin com.nukky.daemon.Main ${daemonArgs}`;
    }
    
    console.log(`[ADB Shell EXEC]: ${sanitizedCmd}`);
    
    const timeout = args.timeoutMs || 30000;
    const result = await Promise.race([
      NativeAdb.execute(sanitizedCmd, timeout),
      new Promise<any>((_, reject) => setTimeout(() => reject(new Error("Hard timeout: Native Android ADB Thread hung uncontrollably")), timeout + 2000))
    ]);
    
    let report = `EXIT CODE: ${result.exitCode}\n`;
    if (result.stdout) report += `STDOUT:\n${result.stdout}\n`;
    if (result.stderr) report += `STDERR:\n${result.stderr}`;
    
    return report;
  } catch (e: any) {
    return `ADB native module threw exception: ${e.message}`;
  }
};
