package com.sharky.visualizerlab;

import android.Manifest;
import android.annotation.SuppressLint;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothManager;
import android.bluetooth.le.BluetoothLeScanner;
import android.bluetooth.le.ScanCallback;
import android.bluetooth.le.ScanFilter;
import android.bluetooth.le.ScanResult;
import android.bluetooth.le.ScanSettings;
import android.content.Context;
import android.media.midi.MidiDevice;
import android.media.midi.MidiDeviceInfo;
import android.media.midi.MidiInputPort;
import android.media.midi.MidiManager;
import android.media.midi.MidiOutputPort;
import android.media.midi.MidiReceiver;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.Looper;
import android.os.ParcelUuid;
import android.view.Window;
import androidx.activity.OnBackPressedCallback;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/** Visualizer Lab native side: app info + MIDI input (Android WebView has no Web MIDI).
 *  The MIDI input code is Loop Studio's LoopNativePlugin MIDI section (2026-10-26).
 *  v0.3: midiSend writes to a device's input port (the Maschine Bridge "Maschine LEDs"
 *  port, to light the active parameter button) on its own thread, never the UI thread. */
@CapacitorPlugin(
    name = "VizNative",
    permissions = {
        @Permission(strings = { Manifest.permission.BLUETOOTH_SCAN, Manifest.permission.BLUETOOTH_CONNECT }, alias = "bluetooth"),
    }
)
public class VizNativePlugin extends Plugin {

    private final Handler main = new Handler(Looper.getMainLooper());

    @PluginMethod
    public void info(PluginCall call) {
        JSObject r = new JSObject();
        r.put("versionName", BuildConfig.VERSION_NAME);
        r.put("versionCode", BuildConfig.VERSION_CODE);
        r.put("device", Build.MANUFACTURER + " " + Build.MODEL);
        r.put("android", Build.VERSION.RELEASE);
        r.put("midiAvailable", getContext().getPackageManager().hasSystemFeature("android.software.midi"));
        call.resolve(r);
    }

    /** 2026-11-04: System.nanoTime()/1000 (µs), for the page's native clock offset (LAN-XI latency). */
    @PluginMethod
    public void clock(PluginCall call) {
        JSObject r = new JSObject();
        r.put("us", System.nanoTime() / 1000);
        call.resolve(r);
    }

    // ------------------------------------------------------------ v0.5 full screen (immersive)
    // setImmersive({on}) hides the status and navigation bars, sticky (a swipe from the edge
    // shows them for a moment and they hide again). While it is on, Back leaves full screen
    // instead of closing the app, and the page gets a "fullscreen" {on:false, reason:"back"}
    // event. Nothing is persisted: a new activity always starts windowed.
    private OnBackPressedCallback fullscreenBack;
    private boolean immersive = false;

    @PluginMethod
    public void setImmersive(PluginCall call) {
        final boolean on = Boolean.TRUE.equals(call.getBoolean("on", false));
        getActivity().runOnUiThread(() -> { applyImmersive(on); JSObject r = new JSObject(); r.put("on", immersive); call.resolve(r); });
    }

    private void applyImmersive(boolean on) {
        Window window = getActivity().getWindow();
        WindowInsetsControllerCompat bars = WindowCompat.getInsetsController(window, window.getDecorView());
        if (on) {
            bars.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
            bars.hide(WindowInsetsCompat.Type.systemBars());
        } else {
            bars.show(WindowInsetsCompat.Type.systemBars());
        }
        immersive = on;
        // Re-register on every entry so this callback is the newest one, ahead of Capacitor's.
        if (fullscreenBack != null) { fullscreenBack.remove(); fullscreenBack = null; }
        if (on && getActivity() instanceof AppCompatActivity) {
            fullscreenBack = new OnBackPressedCallback(true) {
                @Override public void handleOnBackPressed() {
                    applyImmersive(false);
                    JSObject e = new JSObject(); e.put("on", false); e.put("reason", "back");
                    notifyListeners("fullscreen", e);
                }
            };
            ((AppCompatActivity) getActivity()).getOnBackPressedDispatcher().addCallback(getActivity(), fullscreenBack);
        }
    }

    // ------------------------------------------------------------ MIDI input (android.media.midi)
    // Ported from jam-suite's JamNativePlugin. Opens every MIDI source Android lists:
    // USB class-compliant devices, virtual devices (the Maschine Bridge app's
    // "Maschine Bridge" / "Maschine Pads"), and Bluetooth LE MIDI devices once
    // opened (midiScanBle). Hot-plug through MidiManager.DeviceCallback.

    private MidiManager midi;
    private final Map<Integer, MidiDevice> openDevices = new HashMap<>();
    private final Map<Integer, List<MidiOutputPort>> openPorts = new HashMap<>();
    private final Set<String> bleOpened = Collections.synchronizedSet(new HashSet<>());
    private MidiManager.DeviceCallback midiCallback;

    /** Events: "midi" {data:[status,d1,d2], device, type}, "midiDevices" {devices:[…]}. */
    @PluginMethod
    public void midiStart(PluginCall call) {
        if (Build.VERSION.SDK_INT < 23 || !getContext().getPackageManager().hasSystemFeature("android.software.midi")) {
            call.reject("this phone has no Android MIDI"); return;
        }
        midi = (MidiManager) getContext().getSystemService(Context.MIDI_SERVICE);
        if (midi == null) { call.reject("no MidiManager"); return; }
        for (MidiDeviceInfo info : allDevices()) openMidi(info);
        if (midiCallback == null) {
            midiCallback = new MidiManager.DeviceCallback() {
                @Override public void onDeviceAdded(MidiDeviceInfo info) { openMidi(info); emitDevices(); }
                @Override public void onDeviceRemoved(MidiDeviceInfo info) { closeMidi(info.getId()); emitDevices(); }
            };
            midi.registerDeviceCallback(midiCallback, main);
        }
        call.resolve(devicesObj());
    }

    @PluginMethod
    public void midiDevices(PluginCall call) { call.resolve(devicesObj()); }

    @SuppressWarnings("deprecation")
    private List<MidiDeviceInfo> allDevices() {
        List<MidiDeviceInfo> out = new ArrayList<>();
        if (midi == null) return out;
        if (Build.VERSION.SDK_INT >= 33) out.addAll(midi.getDevicesForTransport(MidiManager.TRANSPORT_MIDI_BYTE_STREAM));
        else Collections.addAll(out, midi.getDevices());
        return out;
    }

    private String nameOf(MidiDeviceInfo info) {
        Bundle p = info.getProperties();
        String n = p.getString(MidiDeviceInfo.PROPERTY_NAME);
        if (n == null) n = p.getString(MidiDeviceInfo.PROPERTY_PRODUCT);
        return n == null ? ("MIDI " + info.getId()) : n;
    }

    private String typeOf(MidiDeviceInfo info) {
        return info.getType() == MidiDeviceInfo.TYPE_USB ? "usb" : info.getType() == MidiDeviceInfo.TYPE_BLUETOOTH ? "bluetooth" : "virtual";
    }

    private void openMidi(final MidiDeviceInfo info) {
        // Our own app has no MIDI device service; skip devices with no output ports.
        if (midi == null || info.getOutputPortCount() == 0 || openDevices.containsKey(info.getId())) return;
        midi.openDevice(info, device -> {
            if (device == null) return;
            synchronized (VizNativePlugin.this) { openDevices.put(info.getId(), device); }
            attachPorts(device, nameOf(info), typeOf(info));
            emitDevices();
        }, main);
    }

    // ------------------------------------------------------------ MIDI output (v0.3)
    private HandlerThread outThread;
    private Handler out;
    private MidiInputPort outPort;
    private int outPortDevice = -1;

    private synchronized Handler outHandler() {
        if (out == null) {
            outThread = new HandlerThread("VizMidiOut");
            outThread.start();
            out = new Handler(outThread.getLooper());
        }
        return out;
    }

    /** {device?: name substring (default "Maschine Bridge"), data: [bytes…]} — fire and forget. */
    @PluginMethod
    public void midiSend(PluginCall call) {
        JSArray data = call.getArray("data");
        final String match = call.getString("device", "Maschine Bridge");
        if (data == null || data.length() == 0) { call.resolve(); return; }
        final byte[] bytes = new byte[data.length()];
        try { for (int i = 0; i < bytes.length; i++) bytes[i] = (byte) data.getInt(i); }
        catch (Exception e) { call.reject("bad MIDI data"); return; }
        outHandler().post(() -> {
            MidiInputPort port = inputPortFor(match);
            if (port == null) return;
            try { port.send(bytes, 0, bytes.length); }
            catch (Exception e) { synchronized (VizNativePlugin.this) { closeOutPort(); } }
        });
        call.resolve();
    }

    private synchronized MidiInputPort inputPortFor(String match) {
        if (outPort != null && openDevices.containsKey(outPortDevice)) return outPort;
        closeOutPort();
        String want = match.toLowerCase();
        for (MidiDevice device : openDevices.values()) {
            MidiDeviceInfo info = device.getInfo();
            if (info.getInputPortCount() == 0 || !nameOf(info).toLowerCase().contains(want)) continue;
            MidiInputPort port = device.openInputPort(0);
            if (port == null) continue;
            outPort = port;
            outPortDevice = info.getId();
            return port;
        }
        return null;
    }

    private void closeOutPort() {
        if (outPort != null) try { outPort.close(); } catch (Exception ignored) {}
        outPort = null;
        outPortDevice = -1;
    }

    private synchronized void closeMidi(int id) {
        if (id == outPortDevice) closeOutPort();
        List<MidiOutputPort> ports = openPorts.remove(id);
        if (ports != null) for (MidiOutputPort p : ports) try { p.close(); } catch (Exception ignored) {}
        MidiDevice d = openDevices.remove(id);
        if (d != null) try { d.close(); } catch (Exception ignored) {}
    }

    private void attachPorts(MidiDevice device, final String name, final String type) {
        int n = device.getInfo().getOutputPortCount();
        List<MidiOutputPort> list = new ArrayList<>();
        openPorts.put(device.getInfo().getId(), list);
        for (int p = 0; p < n; p++) {
            MidiOutputPort port = device.openOutputPort(p);
            if (port == null) continue;
            list.add(port);
            port.connect(new MidiReceiver() {
                private int running = 0;
                @Override
                public void onSend(byte[] msg, int offset, int count, long timestamp) {
                    // Split a byte stream into channel messages (running status aware); drop realtime and
                    // sysex, except non-commercial sysex (F0 7D …, the LAN-XI DAQ app's channel levels).
                    // 2026-11-04: every event carries tsUs (the sender's MIDI timestamp; LAN-XI DAQ puts its
                    // estimate of when the tap happened there) and rxUs (now), both System.nanoTime()/1000,
                    // so the page can measure tap → effect latency against clock().
                    final long rxUs = System.nanoTime() / 1000;
                    final long tsUs = timestamp / 1000;
                    int i = offset, end = offset + count;
                    while (i < end) {
                        int b = msg[i] & 0xFF;
                        if (b >= 0xF8) { i++; continue; }
                        if (b == 0xF0) {
                            int start = i;
                            while (i < end && (msg[i] & 0xFF) != 0xF7) i++;
                            if (i < end && i - start >= 2 && (msg[start + 1] & 0xFF) == 0x7D) {
                                JSArray sx = new JSArray();
                                for (int k = start; k <= i; k++) sx.put(msg[k] & 0xFF);
                                JSObject o = new JSObject();
                                o.put("data", sx); o.put("device", name); o.put("type", type);
                                o.put("tsUs", tsUs); o.put("rxUs", rxUs);
                                notifyListeners("midi", o);
                            }
                            i++; continue;
                        }
                        int status;
                        if (b >= 0x80) { status = b; running = b < 0xF0 ? b : 0; i++; }
                        else if (running != 0) status = running;
                        else { i++; continue; }
                        int kind = status & 0xF0;
                        int len = (kind == 0xC0 || kind == 0xD0) ? 1 : (status >= 0xF0 ? 0 : 2);
                        if (i + len > end) break;
                        JSArray data = new JSArray();
                        data.put(status);
                        for (int k = 0; k < len; k++) data.put(msg[i + k] & 0x7F);
                        i += len;
                        if (status >= 0xF0) continue;
                        JSObject o = new JSObject();
                        o.put("data", data);
                        o.put("device", name);
                        o.put("type", type);
                        o.put("tsUs", tsUs);
                        o.put("rxUs", rxUs);
                        notifyListeners("midi", o);
                    }
                }
            });
        }
    }

    private JSObject devicesObj() {
        JSArray arr = new JSArray();
        for (MidiDeviceInfo info : allDevices()) {
            JSObject d = new JSObject();
            d.put("id", info.getId());
            d.put("name", nameOf(info));
            d.put("type", typeOf(info));
            d.put("inputs", info.getOutputPortCount());
            d.put("open", openDevices.containsKey(info.getId()));
            arr.put(d);
        }
        JSObject o = new JSObject();
        o.put("devices", arr);
        return o;
    }

    private void emitDevices() { notifyListeners("midiDevices", devicesObj()); }

    // Bluetooth LE MIDI: Android lists a BLE MIDI device only after an app opens it,
    // so scan for the BLE MIDI service and open what is found.
    private static final ParcelUuid BLE_MIDI = ParcelUuid.fromString("03B80E5A-EDE8-4B33-A751-6CE34EC4C700");
    private ScanCallback bleScan;

    /** {seconds?: number} — event "midiBle" {name, address, state: found|connected|failed|scan-done}. */
    @PluginMethod
    public void midiScanBle(PluginCall call) {
        if (Build.VERSION.SDK_INT < 31) { call.reject("Bluetooth MIDI scan needs Android 12+"); return; }
        if (getPermissionState("bluetooth") != PermissionState.GRANTED) { requestPermissionForAlias("bluetooth", call, "blePermResult"); return; }
        doBleScan(call);
    }

    @PermissionCallback
    private void blePermResult(PluginCall call) {
        if (getPermissionState("bluetooth") != PermissionState.GRANTED) { call.reject("Bluetooth permission denied"); return; }
        doBleScan(call);
    }

    @SuppressLint("MissingPermission")
    private void doBleScan(PluginCall call) {
        if (midi == null) midi = (MidiManager) getContext().getSystemService(Context.MIDI_SERVICE);
        if (midi == null) { call.reject("no MidiManager"); return; }
        BluetoothManager bm = (BluetoothManager) getContext().getSystemService(Context.BLUETOOTH_SERVICE);
        BluetoothAdapter ad = bm == null ? null : bm.getAdapter();
        if (ad == null || !ad.isEnabled()) { call.reject("Bluetooth is off"); return; }
        final BluetoothLeScanner sc = ad.getBluetoothLeScanner();
        if (sc == null) { call.reject("no BLE scanner"); return; }
        int seconds = call.getInt("seconds", 10);
        if (bleScan != null) { try { sc.stopScan(bleScan); } catch (Exception ignored) {} }
        bleScan = new ScanCallback() {
            @Override
            public void onScanResult(int callbackType, ScanResult result) {
                final BluetoothDevice dev = result.getDevice();
                if (dev == null || !bleOpened.add(dev.getAddress())) return;
                final String nm = dev.getName() == null ? dev.getAddress() : dev.getName();
                JSObject o = new JSObject();
                o.put("name", nm); o.put("address", dev.getAddress()); o.put("state", "found");
                notifyListeners("midiBle", o);
                midi.openBluetoothDevice(dev, device -> {
                    JSObject r = new JSObject();
                    r.put("name", nm); r.put("address", dev.getAddress()); r.put("state", device == null ? "failed" : "connected");
                    notifyListeners("midiBle", r);
                    if (device == null) { bleOpened.remove(dev.getAddress()); return; }
                    synchronized (VizNativePlugin.this) { openDevices.put(device.getInfo().getId(), device); }
                    attachPorts(device, nm, "bluetooth");
                    emitDevices();
                }, main);
            }
        };
        List<ScanFilter> filters = new ArrayList<>();
        filters.add(new ScanFilter.Builder().setServiceUuid(BLE_MIDI).build());
        ScanSettings settings = new ScanSettings.Builder().setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY).build();
        try { sc.startScan(filters, settings, bleScan); }
        catch (Exception e) { call.reject("BLE scan: " + e.getMessage()); return; }
        final ScanCallback mine = bleScan;
        main.postDelayed(() -> { try { sc.stopScan(mine); } catch (Exception ignored) {} JSObject o = new JSObject(); o.put("state", "scan-done"); notifyListeners("midiBle", o); }, seconds * 1000L);
        call.resolve();
    }

}
