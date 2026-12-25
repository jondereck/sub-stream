package ai.substream.android.accessibility

import ai.substream.android.data.AppSettings
import ai.substream.android.overlay.CaptionOverlay
import ai.substream.android.service.CaptureRuntimeState
import android.accessibilityservice.AccessibilityService
import android.content.ComponentName
import android.content.Context
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.text.TextUtils
import android.util.Log
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.launch

class CaptionBridgeAccessibilityService : AccessibilityService() {
    private val serviceScope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val mainHandler = Handler(Looper.getMainLooper())
    private var overlay: CaptionOverlay? = null
    private lateinit var controller: CaptionBridgeController

    override fun onServiceConnected() {
        super.onServiceConnected()
        Log.i(TAG, "CaptionBridgeAccessibilityService connected")

        controller = CaptionBridgeController(
            scope = serviceScope,
            onDisplayText = { text ->
                mainHandler.post {
                    if (!CaptureRuntimeState.state.value.bridgeEnabledByUser) return@post
                    ensureOverlayVisible(CaptureRuntimeState.bridgeSettings.value)
                    overlay?.updateCaption(text)
                    CaptureRuntimeState.onCaptionDisplayed(text)
                }
            },
            onStatus = { status ->
                mainHandler.post {
                    if (!CaptureRuntimeState.state.value.bridgeEnabledByUser) return@post
                    CaptureRuntimeState.onStatusUpdate(status)
                    overlay?.updateStatus(status)
                }
            },
        )

        CaptureRuntimeState.setAccessibilityConnected(true)

        serviceScope.launch {
            CaptureRuntimeState.state.collectLatest { snapshot ->
                mainHandler.post {
                    if (snapshot.bridgeEnabledByUser) {
                        ensureOverlayVisible(CaptureRuntimeState.bridgeSettings.value)
                    } else {
                        controller.reset()
                        hideOverlay()
                    }
                }
            }
        }

        serviceScope.launch {
            CaptureRuntimeState.bridgeSettings.collectLatest { settings ->
                mainHandler.post {
                    if (CaptureRuntimeState.state.value.bridgeEnabledByUser) {
                        overlay?.updateStyle(settings)
                    }
                }
            }
        }
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        if (!CaptureRuntimeState.state.value.bridgeEnabledByUser) return
        if (!::controller.isInitialized) return

        val eventPkg = event?.packageName?.toString()
        val settings = CaptureRuntimeState.bridgeSettings.value

        val extracted = extractFromActiveWindows(preferredPackage = eventPkg, eventSource = event?.source)
        if (!extracted.isNullOrBlank()) {
            controller.onCaptionObserved(extracted, settings)
        }
    }

    override fun onInterrupt() {
        if (::controller.isInitialized) {
            controller.reset()
        }
    }

    override fun onDestroy() {
        if (::controller.isInitialized) {
            controller.reset()
        }
        hideOverlay()
        CaptureRuntimeState.setAccessibilityConnected(false)
        serviceScope.cancel()
        super.onDestroy()
    }

    private fun ensureOverlayVisible(settings: AppSettings) {
        if (!Settings.canDrawOverlays(this)) {
            CaptureRuntimeState.stopBridge("Allow display over other apps for Caption Bridge.")
            return
        }
        if (overlay == null) {
            overlay = runCatching {
                CaptionOverlay(this).also {
                    it.show(
                        settings = settings,
                        initialText = "Caption Bridge ready — start Samsung Voice Captioning or Live Caption",
                    )
                }
            }.getOrElse { err ->
                Log.e(TAG, "Caption Bridge overlay failed", err)
                CaptureRuntimeState.stopBridge("Overlay failed: ${err.message ?: err.javaClass.simpleName}")
                null
            }
        } else {
            overlay?.updateStyle(settings)
        }
    }

    private fun hideOverlay() {
        overlay?.hide()
        overlay = null
    }

    private fun extractFromActiveWindows(
        preferredPackage: String?,
        eventSource: AccessibilityNodeInfo?,
    ): String? {
        val packagesToCheck = buildList {
            if (preferredPackage in CaptionExtractor.SUPPORTED_PACKAGES) {
                add(preferredPackage!!)
            }
            CaptionExtractor.SUPPORTED_PACKAGES.forEach { pkg ->
                if (pkg !in this) add(pkg)
            }
        }

        val interactiveWindows = runCatching { windows }.getOrDefault(emptyList())
        for (pkg in packagesToCheck) {
            val roots = mutableListOf<CaptionNode>()
            for (window in interactiveWindows) {
                val rootNode = runCatching { window.root }.getOrNull() ?: continue
                try {
                    val rootPkg = rootNode.packageName?.toString()
                    if (rootPkg == pkg) {
                        roots += snapshotNode(rootNode, depth = 0, counter = NodeCounter())
                    }
                } finally {
                    @Suppress("DEPRECATION")
                    runCatching { rootNode.recycle() }
                }
            }

            if (roots.isEmpty() && eventSource != null && preferredPackage == pkg) {
                roots += snapshotNode(eventSource, depth = 0, counter = NodeCounter())
            }

            val caption = CaptionExtractor.extract(pkg, roots)
            if (!caption.isNullOrBlank()) {
                return caption
            }
        }
        return null
    }

    private fun snapshotNode(
        node: AccessibilityNodeInfo,
        depth: Int,
        counter: NodeCounter,
    ): CaptionNode {
        counter.count++
        val children = if (depth >= MAX_TREE_DEPTH || counter.count >= MAX_NODES_PER_WINDOW) {
            emptyList()
        } else {
            buildList {
                val childCount = node.childCount
                for (i in 0 until childCount) {
                    if (counter.count >= MAX_NODES_PER_WINDOW) break
                    val child = runCatching { node.getChild(i) }.getOrNull() ?: continue
                    try {
                        add(snapshotNode(child, depth + 1, counter))
                    } finally {
                        @Suppress("DEPRECATION")
                        runCatching { child.recycle() }
                    }
                }
            }
        }

        return CaptionNode(
            viewId = node.viewIdResourceName,
            className = node.className?.toString(),
            text = node.text?.toString(),
            children = children,
        )
    }

    private class NodeCounter(var count: Int = 0)

    companion object {
        private const val TAG = "SubStreamCaptionBridge"
        private const val MAX_TREE_DEPTH = 18
        private const val MAX_NODES_PER_WINDOW = 220

        fun isServiceEnabled(context: Context): Boolean {
            if (CaptureRuntimeState.state.value.accessibilityConnected) return true
            val enabledServices = Settings.Secure.getString(
                context.contentResolver,
                Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES,
            ) ?: return false
            val expected = ComponentName(context, CaptionBridgeAccessibilityService::class.java)
            val splitter = TextUtils.SimpleStringSplitter(':')
            splitter.setString(enabledServices)
            while (splitter.hasNext()) {
                val component = ComponentName.unflattenFromString(splitter.next())
                if (component == expected) {
                    return true
                }
            }
            return false
        }
    }
}
