package ai.substream.android.service

import ai.substream.android.data.AppSettings
import ai.substream.android.data.CaptureSource
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

data class CaptureStatusSnapshot(
    val isRunning: Boolean = false,
    val activeSource: CaptureSource? = null,
    val statusMessage: String = "Ready",
    val lastError: String? = null,
    val bridgeEnabledByUser: Boolean = false,
    val accessibilityConnected: Boolean = false,
    val latestCaption: String = "",
)

object CaptureRuntimeState {
    private val _state = MutableStateFlow(CaptureStatusSnapshot())
    val state: StateFlow<CaptureStatusSnapshot> = _state.asStateFlow()

    private val _bridgeSettings = MutableStateFlow(AppSettings())
    val bridgeSettings: StateFlow<AppSettings> = _bridgeSettings.asStateFlow()

    fun onServiceStarted(source: CaptureSource, status: String) {
        _state.update {
            it.copy(
                isRunning = true,
                activeSource = source,
                statusMessage = status,
                lastError = null,
            )
        }
    }

    fun onStatusUpdate(status: String) {
        _state.update { it.copy(statusMessage = status) }
    }

    fun onCaptionDisplayed(caption: String) {
        _state.update { it.copy(latestCaption = caption) }
    }

    fun onServiceError(error: String) {
        _state.update {
            it.copy(
                isRunning = false,
                activeSource = null,
                statusMessage = error,
                lastError = error,
            )
        }
    }

    fun onServiceStopped(status: String = "Capture stopped") {
        _state.update {
            if (it.activeSource == CaptureSource.CaptionBridge && it.bridgeEnabledByUser) {
                it
            } else {
                it.copy(
                    isRunning = false,
                    activeSource = null,
                    statusMessage = status,
                )
            }
        }
    }

    fun setAccessibilityConnected(connected: Boolean) {
        _state.update { current ->
            val stillRunning = if (!connected && current.activeSource == CaptureSource.CaptionBridge) {
                false
            } else {
                current.isRunning
            }
            val nextSource = if (!connected && current.activeSource == CaptureSource.CaptionBridge) {
                null
            } else {
                current.activeSource
            }
            val nextStatus = if (!connected && current.bridgeEnabledByUser) {
                "Accessibility Caption Bridge disconnected."
            } else {
                current.statusMessage
            }
            current.copy(
                accessibilityConnected = connected,
                isRunning = stillRunning,
                activeSource = nextSource,
                bridgeEnabledByUser = if (connected) current.bridgeEnabledByUser else false,
                statusMessage = nextStatus,
            )
        }
    }

    fun startBridge(settings: AppSettings) {
        _bridgeSettings.value = settings
        _state.update {
            it.copy(
                isRunning = true,
                activeSource = CaptureSource.CaptionBridge,
                bridgeEnabledByUser = true,
                statusMessage = "Listening for Samsung Voice Captioning / Live Caption",
                lastError = null,
            )
        }
    }

    fun updateBridgeSettings(settings: AppSettings) {
        _bridgeSettings.value = settings
    }

    fun stopBridge(status: String = "Caption Bridge stopped") {
        _state.update { current ->
            val wasBridge = current.activeSource == CaptureSource.CaptionBridge
            current.copy(
                bridgeEnabledByUser = false,
                isRunning = if (wasBridge) false else current.isRunning,
                activeSource = if (wasBridge) null else current.activeSource,
                statusMessage = if (wasBridge) status else current.statusMessage,
            )
        }
    }
}
