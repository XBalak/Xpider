package com.xpider

import com.facebook.react.uimanager.SimpleViewManager
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.uimanager.annotations.ReactProp

/**
 * Registers XpiderZoomPageView for React Native (works with Fabric interop in RN 0.89+).
 */
class XpiderZoomPageManager : SimpleViewManager<XpiderZoomPageView>() {
    companion object {
        const val REACT_CLASS = "XpiderZoomPage"
    }

    override fun getName(): String = REACT_CLASS

    override fun createViewInstance(reactContext: ThemedReactContext): XpiderZoomPageView {
        return XpiderZoomPageView(reactContext)
    }

    @ReactProp(name = "sourceUri")
    fun setSourceUri(view: XpiderZoomPageView, uri: String?) {
        view.setSourceUri(uri)
    }

    @ReactProp(name = "fitMode")
    fun setFitMode(view: XpiderZoomPageView, fitMode: String?) {
        view.setFitModeProp(fitMode)
    }

    @ReactProp(name = "readingDirection")
    fun setReadingDirection(view: XpiderZoomPageView, readingDirection: String?) {
        view.setReadingDirectionProp(readingDirection)
    }

    @ReactProp(name = "doubleTapZoomScale", defaultFloat = 2.5f)
    fun setDoubleTapZoomScale(view: XpiderZoomPageView, scale: Float) {
        view.setDoubleTapZoomScaleProp(scale)
    }

    @ReactProp(name = "maxZoomScale", defaultFloat = 5.0f)
    fun setMaxZoomScale(view: XpiderZoomPageView, scale: Float) {
        view.setMaxZoomScaleProp(scale)
    }

    @ReactProp(name = "keepZoomLevel", defaultBoolean = false)
    fun setKeepZoomLevel(view: XpiderZoomPageView, keepZoomLevel: Boolean) {
        view.setKeepZoomLevelProp(keepZoomLevel)
    }

    @ReactProp(name = "initialZoomRatio", defaultFloat = 1.0f)
    fun setInitialZoomRatio(view: XpiderZoomPageView, ratio: Float) {
        view.setInitialZoomRatioProp(ratio)
    }

    @ReactProp(name = "resetToken", defaultInt = 0)
    fun setResetToken(view: XpiderZoomPageView, resetToken: Int) {
        view.setResetTokenProp(resetToken)
    }

    override fun getExportedCustomDirectEventTypeConstants(): Map<String, Any> {
        val base = super.getExportedCustomDirectEventTypeConstants()?.toMutableMap() ?: mutableMapOf()
        base[XpiderZoomPageView.EVENT_SINGLE_TAP] = mapOf("registrationName" to "onSingleTap")
        base[XpiderZoomPageView.EVENT_PAGE_SWIPE] = mapOf("registrationName" to "onPageSwipe")
        base[XpiderZoomPageView.EVENT_ZOOM_CHANGE] = mapOf("registrationName" to "onZoomChange")
        base[XpiderZoomPageView.EVENT_IMAGE_LOAD] = mapOf("registrationName" to "onImageLoad")
        base[XpiderZoomPageView.EVENT_IMAGE_ERROR] = mapOf("registrationName" to "onImageError")
        return base
    }
}
