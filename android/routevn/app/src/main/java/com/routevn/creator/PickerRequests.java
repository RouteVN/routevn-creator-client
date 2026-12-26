package com.routevn.creator;

import android.os.Bundle;
import java.util.LinkedHashMap;
import java.util.Map;
import org.json.JSONException;
import org.json.JSONObject;

// The pickers a page has open. While a picker is in front, Android can end the
// page's renderer, the activity or the whole process to free memory. The
// picker still answers, so its request is kept, with the data its page sent to
// carry on, until the next page takes it.
//
// Used from the main thread, where pickers open and answer, and from the bridge
// thread, where the next page takes the request.
final class PickerRequests {
    private static final String STATE_KEY = "routevnInterruptedPicker";

    // The running page's pickers, oldest first: request ID to
    // {requestId, context, result}. A picker stays here until the page has its
    // answer. `result` is missing until the picker answers.
    private final Map<String, JSONObject> open = new LinkedHashMap<>();
    // The last request whose page is gone.
    private String outlivedPage;
    // The picker whose page is gone.
    private JSONObject interrupted;

    synchronized void opened(String requestId, String context) {
        JSONObject request = new JSONObject();
        put(request, "requestId", requestId);
        put(request, "context", context);
        open.put(requestId, request);
    }

    // Only one picker can be in front, so the newest is the one to keep.
    synchronized void pageLost() {
        for (JSONObject request : open.values()) {
            interrupted = request;
            outlivedPage = request.optString("requestId");
        }
        open.clear();
    }

    // Android delivers a picker's answer before the activity is in front again.
    // A request still without one by then never gets one: it comes from a state
    // saved before its picker answered an activity that is gone.
    synchronized void activityInFront() {
        if (interrupted != null && !interrupted.has("result")) {
            interrupted = null;
        }
    }

    // Whether the page that made this request is gone. Another page can only
    // open a picker once that one has closed.
    synchronized boolean hasOutlivedPage(String requestId) {
        return requestId.equals(outlivedPage);
    }

    // Takes a picker's answer. True when it is kept for the next page, false
    // when the running page made the request and is to be sent the answer. The
    // renderer can be gone before Android says so, so the answer is kept until
    // `delivered`.
    synchronized boolean answered(JSONObject result) {
        String requestId = result.optString("requestId");
        if (interrupted == null || !requestId.equals(interrupted.optString("requestId"))) {
            JSONObject request = open.get(requestId);
            if (request != null) {
                put(request, "result", result);
            }
            return false;
        }
        put(interrupted, "result", result);
        return true;
    }

    // The running page has the answer.
    synchronized void delivered(String requestId) {
        open.remove(requestId);
    }

    // Hands the interrupted request to the page that is starting, once. A
    // picker that has not answered yet then answers to this page.
    synchronized JSONObject take() {
        JSONObject taken = interrupted;
        interrupted = null;
        if (taken != null && !taken.has("result")) {
            opened(taken.optString("requestId"), taken.optString("context"));
        }
        return taken;
    }

    // Saves what a new activity needs. It belongs to the activity's own saved
    // state, so Android drops it with the task it was made in.
    synchronized void save(Bundle state) {
        JSONObject saved = interrupted;
        for (JSONObject request : open.values()) {
            saved = request;
        }
        if (saved != null) {
            state.putString(STATE_KEY, saved.toString());
        }
    }

    synchronized void restore(Bundle state) {
        String saved = state.getString(STATE_KEY);
        if (saved == null) {
            return;
        }
        try {
            interrupted = new JSONObject(saved);
            outlivedPage = interrupted.optString("requestId");
        } catch (JSONException error) {
            interrupted = null;
        }
    }

    private static void put(JSONObject target, String name, Object value) {
        try {
            target.put(name, value);
        } catch (JSONException error) {
            // Thrown only for a null name or a non-finite number.
            throw new IllegalStateException(error);
        }
    }
}
