package com.nukky.mobile

import android.os.Bundle
import com.facebook.react.ReactActivity
import com.facebook.react.ReactActivityDelegate
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint.fabricEnabled
import com.facebook.react.defaults.DefaultReactActivityDelegate

class MainActivity : ReactActivity() {

  companion object {
    /**
     * When true, the ReactActivityDelegate's onPause is suppressed
     * so React Native doesn't fire onHostPause — keeping the JS bridge alive.
     */
    @JvmStatic
    var keepAlive: Boolean = false
  }

  override fun getMainComponentName(): String = "NukkyMobile"

  /**
   * Custom delegate that conditionally skips onHostPause when keepAlive is set.
   * This is the clean way to prevent React Native from freezing the JS thread
   * without violating Android's Activity lifecycle requirements.
   */
  override fun createReactActivityDelegate(): ReactActivityDelegate =
      object : DefaultReactActivityDelegate(this, mainComponentName, fabricEnabled) {
        override fun onPause() {
          if (keepAlive) {
            android.util.Log.i("NukkyMain", "🛸 Astronaut Mode: Delegate.onPause() SKIPPED — JS bridge stays alive")
            // Don't call super.onPause() on the delegate — this prevents onHostPause
          } else {
            super.onPause()
          }
        }
      }
}
