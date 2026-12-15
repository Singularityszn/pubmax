package com.pubmaxx.app;

import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.util.Base64;
import android.util.AtomicFile;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;

@CapacitorPlugin(name = "SignPostcard")
public final class SignPostcardPlugin extends Plugin {
    @PluginMethod
    public void cache(PluginCall call) {
        String png = call.getString("png");
        if (png == null || png.length() > 1024 * 1024) {
            call.reject("Invalid postcard");
            return;
        }
        try {
            byte[] data = Base64.decode(png, Base64.NO_WRAP);
            BitmapFactory.Options size = new BitmapFactory.Options();
            size.inJustDecodeBounds = true;
            BitmapFactory.decodeByteArray(data, 0, data.length, size);
            if (size.outWidth != 1440 || size.outHeight != 960 || !"image/png".equals(size.outMimeType)) {
                call.reject("Invalid postcard");
                return;
            }
            Bitmap image = BitmapFactory.decodeByteArray(data, 0, data.length);
            if (image == null) {
                call.reject("Invalid postcard");
                return;
            }
            File file = new File(getContext().getCacheDir(), "pub-sign-safari.png");
            AtomicFile target = new AtomicFile(file);
            FileOutputStream out = null;
            try {
                out = target.startWrite();
                if (!image.compress(Bitmap.CompressFormat.PNG, 100, out)) throw new IOException();
                target.finishWrite(out);
            } catch (IOException | RuntimeException error) {
                target.failWrite(out);
                throw error;
            } finally {
                image.recycle();
            }
            JSObject result = new JSObject();
            result.put("uri", file.toURI().toString());
            call.resolve(result);
        } catch (IOException | RuntimeException error) {
            call.reject("Could not prepare the postcard");
        }
    }
}
