---
name: android-ui
description: "Read and operate the screen of an Android device or emulator over adb, as text instead of screenshots. Use when a task needs to see what an Android screen shows, tap or type in an app, or check the result of an action on the device."
---

# Android UI

Reads the screen with `uiautomator dump` and prints it as text. Nothing is installed on the device; only `adb` is needed on the host.

## Pick the Device

```bash
adb devices -l
```

With more than one device, pass `-s <serial>` to every command below, or set `ANDROID_SERIAL`. Ask which device to use when the task does not say.

## Read the Screen

```bash
./scripts/snapshot.js -s <serial>               # activity, text, controls and scrollable areas (up to 2000 chars)
./scripts/snapshot.js -s <serial> -i            # controls and scrollable areas only
./scripts/snapshot.js -s <serial> --screenshot  # the text view plus a screenshot, for layout or colour questions
```

Run `snapshot.js` whenever you need to see the screen, and again after every action. Example output:

```
screen: com.example.app/.MainActivity 1024x552
text "Network settings"
switch "Wi-Fi" #wifi_switch @960,120 [checked]
textbox "Password" value="[redacted]" #password @512,240 [focused]
button "Connect" #btn_connect @512,320
scrollable @512,450 1024x200
```

- `@x,y` is the centre of the element in screen pixels, the same coordinates `input tap` takes.
- `#id` is the end of the view's resource id. A control's label comes from its own text or content description, or from the text inside it.
- Password values print as `[redacted]`. Views the system reports as not visible are left out.

The script takes a screenshot by itself, prints the path to read, and exits 0, in two cases: the UI dump keeps failing (usually a screen that never stops animating), or the screen has no controls and almost no text (a game, video, map or camera view). Read the screenshot only then, or when the question is about how the screen looks.

## Act

```bash
adb -s <serial> shell input tap 512 320
adb -s <serial> shell input swipe 512 500 512 400 300   # drag up inside a scrollable area to scroll down
adb -s <serial> shell input text 'user@example.com'     # ASCII only; write a space as %s
adb -s <serial> shell input keyevent BACK               # also HOME, ENTER, DEL, TAB
```

Tap a textbox before typing into it. `input text` cannot type Chinese or other non-ASCII text; report that as a blocker rather than working around it with the clipboard or an IME the user did not install.

## Limits

- WebView, Flutter, games and custom-drawn views often expose little or nothing to `uiautomator`; the automatic screenshot covers those screens.
- A screen marked secure, such as a payment page, comes out black in screenshots.
- `uiautomator dump` can fail while another UI automation session, such as Appium or a running instrumentation test, holds the device.
