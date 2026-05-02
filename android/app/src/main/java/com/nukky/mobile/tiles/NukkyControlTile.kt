package com.nukky.mobile.tiles

import android.service.quicksettings.Tile
import android.service.quicksettings.TileService
import android.util.Log

class NukkyControlTile : TileService() {
    companion object {
        private const val TAG = "NukkyControlTile"
    }

    override fun onStartListening() {
        super.onStartListening()
        // Tile becomes visible to user
        updateTileState(Tile.STATE_INACTIVE)
    }

    override fun onStopListening() {
        super.onStopListening()
    }

    override fun onClick() {
        super.onClick()
        Log.d(TAG, "Tile Clicked")
        // The tile acts as a trigger for the AI/Guider.
        // We pulse the state to show response.
        
        val tile = qsTile
        if (tile != null) {
            updateTileState(Tile.STATE_ACTIVE)
            // Pulse active color for 500ms then revert so it acts as a button, not a static toggle.
            android.os.Handler(mainLooper).postDelayed({
                updateTileState(Tile.STATE_INACTIVE)
            }, 500)
        }

        // Ideally, broadcast this click to the React Native JS thread 
        // to spawn an AI prompt (e.g. "User tapped the master tile").
    }

    private fun updateTileState(state: Int) {
        val tile = qsTile ?: return
        tile.state = state
        tile.updateTile()
    }
}
