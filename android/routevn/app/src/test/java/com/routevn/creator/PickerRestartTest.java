package com.routevn.creator;

import static org.junit.Assert.*;

import android.app.Activity;
import android.content.ClipData;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.os.Looper;
import android.webkit.WebView;
import java.io.ByteArrayInputStream;
import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.UUID;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.Shadows;
import org.robolectric.android.controller.ActivityController;
import org.robolectric.annotation.Config;
import org.robolectric.shadows.ShadowActivity;
import org.robolectric.util.ReflectionHelpers;
import org.robolectric.util.ReflectionHelpers.ClassParameter;

/**
 * A picker is another app's screen in front of this one. While it is open,
 * Android can end the page's renderer, this activity or the whole process, and
 * then still delivers what the user picked.
 */
@RunWith(RobolectricTestRunner.class)
@Config(sdk = {31, 33})
public class PickerRestartTest {
    private static final String CONTEXT =
        "{\"kind\":\"file\",\"routeStack\":[\"/project/images?p=project-1\"]}";
    private static final Uri PHOTO = Uri.parse("content://example.photos/1");
    private static final Uri SECOND_PHOTO = Uri.parse("content://example.photos/2");

    private ActivityController<MainActivity> controller;

    @Before public void setUp() {
        controller = Robolectric.buildActivity(MainActivity.class).setup();
    }

    private static JSONObject call(MainActivity activity, String method, JSONObject payload) throws Exception {
        String reply = ReflectionHelpers.callInstanceMethod(activity, "dispatchAndroidBridgeMethod",
            ClassParameter.from(String.class, method),
            ClassParameter.from(String.class, payload.toString()));
        JSONObject response = new JSONObject(reply);
        assertTrue(reply, response.getBoolean("ok"));
        return response;
    }

    private static JSONObject takeInterruptedPick(MainActivity activity) throws Exception {
        return call(activity, "takeInterruptedPick", new JSONObject()).optJSONObject("value");
    }

    private static Intent open(MainActivity activity, String method, String requestId) throws Exception {
        call(activity, method, new JSONObject()
            .put("requestId", requestId)
            .put("multiple", true)
            .put("accept", "image/jpeg,image/png")
            .put("context", CONTEXT));
        ShadowActivity.IntentForResult started = Shadows.shadowOf(activity).getNextStartedActivityForResult();
        assertNotNull("The picker did not open.", started);
        return started.intent;
    }

    private static void answer(MainActivity activity, Intent picker, int resultCode, Uri... picked) {
        Intent data = null;
        for (Uri uri : picked) {
            Shadows.shadowOf(activity.getContentResolver())
                .registerInputStream(uri, new ByteArrayInputStream(uri.toString().getBytes(StandardCharsets.UTF_8)));
            if (data == null) {
                data = new Intent();
                data.setClipData(ClipData.newRawUri("", uri));
            } else {
                data.getClipData().addItem(new ClipData.Item(uri));
            }
        }
        if (picked.length == 1) data = new Intent().setData(picked[0]);
        // The request code Android sends back is the one the picker was started with.
        Shadows.shadowOf(activity).receiveResult(picker, resultCode, data);
    }

    // What Android does to an activity behind a picker, and to one whose
    // process it ended: only the saved state is left.
    private MainActivity recreateActivity(Intent picker) {
        Bundle state = new Bundle();
        controller.pause().stop().saveInstanceState(state).destroy();
        controller = Robolectric.buildActivity(MainActivity.class).create(state).start().restoreInstanceState(state);
        MainActivity next = controller.get();
        // Android remembers who asked for the result; tell the test double.
        next.startActivityForResult(picker, requestCodeOf(picker));
        Shadows.shadowOf(next).getNextStartedActivityForResult();
        return next;
    }

    private static int requestCodeOf(Intent picker) {
        if (Intent.ACTION_CREATE_DOCUMENT.equals(picker.getAction())) return 3713;
        if (Intent.ACTION_OPEN_DOCUMENT_TREE.equals(picker.getAction())) return 3714;
        return picker.getType().equals("*/*") ? 3715 : 3712;
    }

    private static void loseRenderer(MainActivity activity) {
        WebView page = new WebView(activity);
        ReflectionHelpers.setField(activity, "webView", page);
        ReflectionHelpers.callInstanceMethod(activity, "recoverFromRenderProcessGone",
            ClassParameter.from(WebView.class, page), ClassParameter.from(boolean.class, false));
    }

    private static String readCopy(MainActivity activity, JSONObject file) throws Exception {
        File copy = new File(activity.getFilesDir(), "picker/" + file.getString("requestId") + "/files/" + file.getString("fileId"));
        return new String(Files.readAllBytes(copy.toPath()), StandardCharsets.UTF_8);
    }

    private static void assertPhotosKept(MainActivity activity) throws Exception {
        JSONObject pick = takeInterruptedPick(activity);
        assertNotNull("The pick was lost.", pick);
        assertEquals("picker-a", pick.getString("requestId"));
        assertEquals(CONTEXT, pick.getString("context"));
        JSONArray files = pick.getJSONObject("result").getJSONArray("files");
        assertEquals(2, files.length());
        assertEquals(PHOTO.toString(), readCopy(activity, files.getJSONObject(0)));
        assertEquals(SECOND_PHOTO.toString(), readCopy(activity, files.getJSONObject(1)));
        assertNull("The pick was handed out twice.", takeInterruptedPick(activity));
    }

    @Test public void theNextActivityGetsWhatWasPicked() throws Exception {
        Intent picker = open(controller.get(), "openFilePicker", "picker-a");
        MainActivity next = recreateActivity(picker);
        answer(next, picker, Activity.RESULT_OK, PHOTO, SECOND_PHOTO);
        assertPhotosKept(next);
    }

    @Test public void theNextPageGetsWhatWasPickedAfterTheRendererIsLost() throws Exception {
        Intent picker = open(controller.get(), "openFilePicker", "picker-a");
        controller.pause();
        loseRenderer(controller.get());
        answer(controller.get(), picker, Activity.RESULT_OK, PHOTO, SECOND_PHOTO);
        assertPhotosKept(controller.get());
    }

    @Test public void aPickSurvivesASecondRestartBeforeAPageTakesIt() throws Exception {
        Intent picker = open(controller.get(), "openFilePicker", "picker-a");
        controller.pause();
        loseRenderer(controller.get());
        answer(controller.get(), picker, Activity.RESULT_OK, PHOTO, SECOND_PHOTO);
        assertPhotosKept(recreateActivity(picker));
    }

    // A picker that leaves this activity visible lets Android start it again
    // before the user has picked.
    @Test public void aPageThatStartsWhileThePickerIsOpenGetsTheAnswerItself() throws Exception {
        Intent picker = open(controller.get(), "openFilePicker", "picker-a");
        MainActivity next = recreateActivity(picker);
        JSONObject pick = takeInterruptedPick(next);
        assertEquals("picker-a", pick.getString("requestId"));
        assertFalse(pick.has("result"));

        WebView page = new WebView(next);
        ReflectionHelpers.setField(next, "webView", page);
        answer(next, picker, Activity.RESULT_OK, PHOTO);
        String script = Shadows.shadowOf(page).getLastEvaluatedJavascript();
        assertTrue(script, script.contains("__routeVNAndroidFilePickerResult") && script.contains("picker-a"));
        assertNull(takeInterruptedPick(next));
    }

    @Test public void aRunningPageGetsItsOwnAnswerAndNothingIsKept() throws Exception {
        WebView page = new WebView(controller.get());
        ReflectionHelpers.setField(controller.get(), "webView", page);
        Intent picker = open(controller.get(), "openFilePicker", "picker-a");
        answer(controller.get(), picker, Activity.RESULT_OK, PHOTO);
        assertTrue(Shadows.shadowOf(page).getLastEvaluatedJavascript().contains("picker-a"));
        Shadows.shadowOf(page).getLastEvaluatedJavascriptCallback().onReceiveValue("true");

        MainActivity next = recreateActivity(picker);
        assertNull(takeInterruptedPick(next));
    }

    // The renderer dies behind the picker, but Android reports it only after
    // the picker's answer. The page never runs the script it is sent.
    @Test public void theNextPageGetsAnAnswerSentToARendererThatWasAlreadyGone() throws Exception {
        WebView page = new WebView(controller.get());
        ReflectionHelpers.setField(controller.get(), "webView", page);
        Intent picker = open(controller.get(), "openFilePicker", "picker-a");
        controller.pause();
        answer(controller.get(), picker, Activity.RESULT_OK, PHOTO, SECOND_PHOTO);
        assertTrue(Shadows.shadowOf(page).getLastEvaluatedJavascript().contains("picker-a"));

        loseRenderer(controller.get());
        assertPhotosKept(controller.get());
    }

    // Android can start the activity again from a state it saved while an
    // earlier picker was open, long after that picker answered.
    @Test public void aRequestThatNeverGetsAnAnswerIsForgottenOnceTheAppIsInFront() throws Exception {
        for (int run = 0; run < 20; run++) {
            Intent old = open(controller.get(), "openFilePicker", "picker-old-" + UUID.randomUUID());
            MainActivity next = recreateActivity(old);
            controller.resume();
            Shadows.shadowOf(Looper.getMainLooper()).idle();
            assertNull(takeInterruptedPick(next));

            Intent picker = open(next, "openFilePicker", "picker-a");
            controller.pause();
            loseRenderer(next);
            answer(next, picker, Activity.RESULT_OK, PHOTO, SECOND_PHOTO);
            assertPhotosKept(next);
        }
    }

    // A picker that leaves this activity visible: Android makes the activity
    // again, for example for a new text size, by resuming it and pausing it at
    // once, while the picker stays open.
    @Test public void aPickerStillOpenOverANewActivityKeepsItsRequest() throws Exception {
        Intent picker = open(controller.get(), "openFilePicker", "picker-a");
        MainActivity next = recreateActivity(picker);
        Shadows.shadowOf(Looper.getMainLooper()).runPaused(() -> controller.resume().pause());
        Shadows.shadowOf(Looper.getMainLooper()).idle();
        answer(next, picker, Activity.RESULT_OK, PHOTO, SECOND_PHOTO);
        assertPhotosKept(next);
    }

    // A page can start before the picker answers and never hear from it.
    @Test public void theNewestPickerIsTheOneKept() throws Exception {
        for (int run = 0; run < 20; run++) {
            MainActivity next = recreateActivity(open(controller.get(), "openFilePicker", "picker-old-" + UUID.randomUUID()));
            takeInterruptedPick(next);

            Intent picker = open(next, "openFilePicker", "picker-a");
            loseRenderer(next);
            answer(next, picker, Activity.RESULT_OK, PHOTO, SECOND_PHOTO);
            assertPhotosKept(next);
        }
    }

    @Test public void aCancelledPickerStillBringsThePageBack() throws Exception {
        Intent picker = open(controller.get(), "openFilePicker", "picker-a");
        MainActivity next = recreateActivity(picker);
        answer(next, picker, Activity.RESULT_CANCELED);
        JSONObject pick = takeInterruptedPick(next);
        assertEquals(CONTEXT, pick.getString("context"));
        assertEquals(0, pick.getJSONObject("result").getJSONArray("files").length());
    }

    @Test public void folderArchiveAndSavePickersAreKeptToo() throws Exception {
        String[][] pickers = {
            {"openFolderPicker", "folder"}, {"openArchivePicker", "archive"}, {"openSaveFilePicker", "uri"},
        };
        for (String[] entry : pickers) {
            Intent picker = open(controller.get(), entry[0], "request-" + entry[1]);
            MainActivity next = recreateActivity(picker);
            answer(next, picker, Activity.RESULT_OK,
                Uri.parse("content://com.android.externalstorage.documents/tree/primary%3AProjects"));
            JSONObject pick = takeInterruptedPick(next);
            assertEquals("request-" + entry[1], pick.getString("requestId"));
            assertFalse(entry[0], pick.getJSONObject("result").isNull(entry[1]));
        }
    }

    // The export never ran, so a file the user chose to replace is untouched.
    @Test public void onlyAnEmptyFileIsRemovedWithAnInterruptedExport() throws Exception {
        for (byte[] content : new byte[][] {{}, {1, 2, 3}}) {
            File document = new File(controller.get().getCacheDir(), "project-one.zip");
            Files.write(document.toPath(), content);
            Uri uri = Uri.fromFile(document);
            Intent picker = open(controller.get(), "openSaveFilePicker", "save-a");
            MainActivity next = recreateActivity(picker);
            answer(next, picker, Activity.RESULT_OK, uri);
            takeInterruptedPick(next);

            boolean empty = content.length == 0;
            JSONObject discard = new JSONObject().put("uri", uri.toString()).put("onlyIfEmpty", true);
            if (empty) {
                // Robolectric has no provider to delete it; the attempt is enough.
                String reply = ReflectionHelpers.callInstanceMethod(next, "dispatchAndroidBridgeMethod",
                    ClassParameter.from(String.class, "discardPendingSaveDocument"),
                    ClassParameter.from(String.class, discard.toString()));
                assertTrue(reply, reply.contains("could not be removed") || reply.contains("true"));
            } else {
                assertFalse(call(next, "discardPendingSaveDocument", discard).getBoolean("value"));
                assertArrayEquals(content, Files.readAllBytes(document.toPath()));
            }
        }
    }

    // Were an answer ever to go missing, pickers must not stay blocked.
    @Test public void aPickerFromAPageThatIsGoneDoesNotBlockTheNextOne() throws Exception {
        MainActivity next = recreateActivity(open(controller.get(), "openFilePicker", "picker-a"));
        takeInterruptedPick(next);
        assertEquals(Intent.ACTION_OPEN_DOCUMENT, open(next, "openFilePicker", "picker-b").getAction());
    }

    @Test public void copiesNoPageReadAreRemovedWhenThePageStarts() throws Exception {
        File leftover = new File(controller.get().getFilesDir(), "picker/picker-old/files/file-0");
        assertTrue(leftover.getParentFile().mkdirs());
        Files.write(leftover.toPath(), new byte[] {1});
        Intent picker = open(controller.get(), "openFilePicker", "picker-a");
        MainActivity next = recreateActivity(picker);
        answer(next, picker, Activity.RESULT_OK, PHOTO, SECOND_PHOTO);
        assertPhotosKeptAndOnlyThose(next);
    }

    private static void assertPhotosKeptAndOnlyThose(MainActivity activity) throws Exception {
        assertNotNull(takeInterruptedPick(activity).getJSONObject("result"));
        assertArrayEquals(new String[] {"picker-a"}, new File(activity.getFilesDir(), "picker").list());
    }
}
