package com.pubmaxx.app;

import android.Manifest;
import android.content.pm.PackageManager;
import android.webkit.GeolocationPermissions;
import androidx.core.content.ContextCompat;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeWebChromeClient;

/**
 * Capacitor counts "approximate only" as not allowed yet, so each new watch in
 * the page opened Android's question again. A live share starts one a minute.
 */
final class LocationWebChromeClient extends BridgeWebChromeClient {

    private final Bridge bridge;
    private final Question question = new Question();

    LocationWebChromeClient(Bridge bridge) {
        super(bridge);
        this.bridge = bridge;
    }

    @Override
    public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback callback) {
        int approximate = ContextCompat.checkSelfPermission(bridge.getContext(), Manifest.permission.ACCESS_COARSE_LOCATION);
        if (question.isAnswered(approximate == PackageManager.PERMISSION_GRANTED)) callback.invoke(origin, true, false);
        else super.onGeolocationPermissionsShowPrompt(origin, callback);
    }

    /** Asked once since the app started, and approximate location is allowed now. */
    static final class Question {

        private boolean asked;

        boolean isAnswered(boolean approximateAllowed) {
            boolean answered = asked && approximateAllowed;
            asked = true;
            return answered;
        }
    }
}
