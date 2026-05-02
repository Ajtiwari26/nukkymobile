package com.nukky.mobile.root

import com.facebook.react.bridge.*
import java.io.BufferedReader
import java.io.DataOutputStream
import java.io.InputStreamReader

class RootModule(reactContext: ReactApplicationContext) : ReactContextBaseJavaModule(reactContext) {

    override fun getName(): String {
        return "NukkyRoot"
    }

    @ReactMethod
    fun checkRootAccess(promise: Promise) {
        try {
            val process = Runtime.getRuntime().exec("su")
            val os = DataOutputStream(process.outputStream)
            val osRes = BufferedReader(InputStreamReader(process.inputStream))
            
            os.writeBytes("id\n")
            os.writeBytes("exit\n")
            os.flush()

            process.waitFor()
            val output = osRes.readText()
            val isRooted = output.contains("uid=0(root)")
            
            promise.resolve(isRooted)
        } catch (e: Exception) {
            // Usually throws an IOException if 'su' binary is not found or permission denied
            promise.resolve(false)
        }
    }

    @ReactMethod
    fun executeRootCommand(command: String, promise: Promise) {
        try {
            val process = Runtime.getRuntime().exec("su")
            val os = DataOutputStream(process.outputStream)
            val osRes = BufferedReader(InputStreamReader(process.inputStream))
            val osErr = BufferedReader(InputStreamReader(process.errorStream))
            
            os.writeBytes("$command\n")
            os.writeBytes("exit\n")
            os.flush()

            process.waitFor()
            
            val output = osRes.readText()
            val error = osErr.readText()
            
            if (process.exitValue() == 0) {
                promise.resolve(output)
            } else {
                promise.reject("ROOT_CMD_FAILED", error.ifEmpty { "Command failed with exit code ${process.exitValue()}" })
            }
        } catch (e: Exception) {
            promise.reject("ROOT_EXEC_ERROR", e.message, e)
        }
    }
}
