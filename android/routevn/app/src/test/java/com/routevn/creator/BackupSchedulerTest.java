package com.routevn.creator;

import static org.junit.Assert.*;
import java.io.File;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.List;
import java.util.PriorityQueue;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;

@RunWith(RobolectricTestRunner.class)
@Config(sdk = 33, manifest = Config.NONE, shadows = BackupFixture.CapacityShadow.class)
public class BackupSchedulerTest extends BackupFixture {
    /** Runs scheduled work on the test thread when the clock advances. */
    static final class FakeTimer implements BackupScheduler.Timer {
        static final class Task {
            long at;
            long order;
            Runnable run;
            boolean cancelled;
        }

        long now = 1_000_000;
        private long order;
        private final PriorityQueue<Task> queue = new PriorityQueue<>((a, b) ->
            a.at != b.at ? Long.compare(a.at, b.at) : Long.compare(a.order, b.order));

        public long now() { return now; }
        public void execute(Runnable task) { add(task, 0); }
        public BackupScheduler.Cancellable schedule(Runnable task, long delayMs) {
            Task added = add(task, delayMs);
            return () -> added.cancelled = true;
        }

        private Task add(Runnable run, long delayMs) {
            Task task = new Task();
            task.at = now + delayMs;
            task.order = order++;
            task.run = run;
            queue.add(task);
            return task;
        }

        void advance(long ms) {
            long target = now + ms;
            while (!queue.isEmpty() && queue.peek().at <= target) {
                Task task = queue.poll();
                if (task.cancelled) continue;
                now = Math.max(now, task.at);
                task.run.run();
            }
            // A task may move the clock past the target, as a long copy does.
            now = Math.max(now, target);
        }
    }

    /** Records the job as Android would see it: scheduled until cancelled. */
    static final class FakeJob implements BackupScheduler.JobControl {
        int starts;
        boolean scheduled;
        public void start() {
            assertFalse("scheduled again while scheduled", scheduled);
            starts++;
            scheduled = true;
        }
        public void stop() { scheduled = false; }
    }

    final class TestHost implements BackupScheduler.Host {
        int snapshots;
        int busy;
        Runnable duringSnapshot;
        Runnable duringCounter;
        public JSONArray projects() throws Exception { return storage.projects(); }
        public File root(String id) throws Exception { return storage.root(id); }
        public String name(String id) throws Exception { return storage.name(id); }
        public String counter(String id) throws Exception {
            if (duringCounter != null) duringCounter.run();
            return storage.counter(id);
        }
        public ProjectBackup.Captured snapshot(String id, File database) throws Exception {
            if (busy > 0) {
                busy--;
                throw new ProjectBackup.Failure("busy");
            }
            snapshots++;
            if (duringSnapshot != null) duringSnapshot.run();
            return storage.snapshot(id, database);
        }
    }

    FakeTimer timer;
    FakeJob job;
    TestHost host;
    BackupScheduler scheduler;
    final List<String> statuses = new ArrayList<>();

    @Before public void createScheduler() {
        timer = new FakeTimer();
        job = new FakeJob();
        host = new TestHost();
        scheduler = new BackupScheduler(context, timer, job);
        scheduler.attach(host, statuses::add);
        scheduler.setVisible(true);
        timer.advance(0);
    }

    private JSONObject status() throws Exception { return new JSONObject(scheduler.status()); }

    // Passes started so far: each one publishes "running" when it starts.
    private int passes() throws Exception {
        int count = 0;
        boolean wasRunning = false;
        for (String update : statuses) {
            boolean isRunning = new JSONObject(update).getBoolean("running");
            if (isRunning && !wasRunning) count++;
            wasRunning = isRunning;
        }
        return count;
    }

    private JSONObject statusProject() throws Exception {
        return status().getJSONArray("projects").getJSONObject(0);
    }

    // Ready, then the startup check backs up the new project.
    private void start() throws Exception {
        scheduler.appReady();
        timer.advance(BackupScheduler.STARTUP_DELAY_MS);
        assertEquals(1, host.snapshots);
        assertFalse(statusProject().getString("snapshotAt").isEmpty());
    }

    @Test public void nothingRunsBeforeTheAppIsReady() throws Exception {
        scheduler.noteChange("one");
        timer.advance(10 * 60_000);
        assertEquals(0, host.snapshots);
        assertTrue(status().getBoolean("configured"));
        assertFalse(status().getBoolean("loading"));
        assertFalse(status().getBoolean("checked"));
        scheduler.appReady();
        timer.advance(BackupScheduler.STARTUP_DELAY_MS - 1);
        assertEquals(0, host.snapshots);
        timer.advance(1);
        assertEquals(1, host.snapshots);
        JSONObject project = statusProject();
        assertTrue(status().getBoolean("checked"));
        assertFalse(project.getBoolean("pending"));
        assertEquals("", project.getString("error"));
        assertTrue(project.getString("backupFolderPath").endsWith("Project One-one"));
        ProjectBackup.validateDatabase(output("project.db"), "one");
    }

    @Test public void statusBeforeTheFirstCheckShowsSavedBackupTimes() throws Exception {
        start();
        String snapshotAt = statusProject().getString("snapshotAt");
        BackupScheduler restarted = new BackupScheduler(context, timer, job);
        timer.advance(0);
        JSONObject project = new JSONObject(restarted.status()).getJSONArray("projects").getJSONObject(0);
        assertEquals("one", project.getString("id"));
        assertEquals(snapshotAt, project.getString("snapshotAt"));
    }

    @Test public void errorsSavedByAnEarlierRunAreShownButNotCountedAsNewFailures() throws Exception {
        host.busy = 1;
        scheduler.appReady();
        timer.advance(BackupScheduler.STARTUP_DELAY_MS);
        assertEquals(1, statusProject().getInt("failures"));
        BackupScheduler restarted = new BackupScheduler(context, timer, job);
        timer.advance(0);
        JSONObject project = new JSONObject(restarted.status()).getJSONArray("projects").getJSONObject(0);
        assertEquals("busy", project.getString("error"));
        assertTrue(project.getBoolean("pending"));
        assertEquals(0, project.getInt("failures"));
    }

    @Test public void changesAreBackedUpAfterAQuietPeriod() throws Exception {
        start();
        revision = "2:0";
        scheduler.noteChange("one");
        timer.advance(BackupScheduler.QUIET_MS - 1);
        assertEquals(1, host.snapshots);
        timer.advance(1);
        assertEquals(2, host.snapshots);
        assertEquals("2:0", new JSONObject(Files.readString(output("backup.json").toPath())).getString("changeCounter"));
        // An unchanged project is not copied again.
        scheduler.noteChange("one");
        timer.advance(BackupScheduler.QUIET_MS);
        assertEquals(2, host.snapshots);
    }

    @Test public void continuousEditingIsBackedUpWithinTheMaximumWait() throws Exception {
        start();
        long editingStarted = timer.now();
        for (int edit = 0; edit < 30 && host.snapshots == 1; edit++) {
            revision = (edit + 2) + ":0";
            scheduler.noteChange("one");
            timer.advance(10_000);
        }
        assertEquals(2, host.snapshots);
        assertTrue(timer.now() - editingStarted <= BackupScheduler.MAX_WAIT_MS + 10_000);
    }

    @Test public void aBusyProjectIsRetriedWithinSeconds() throws Exception {
        host.busy = 2;
        scheduler.appReady();
        timer.advance(BackupScheduler.STARTUP_DELAY_MS);
        assertEquals("busy", statusProject().getString("error"));
        timer.advance(BackupScheduler.BUSY_RETRY_MS);
        timer.advance(BackupScheduler.BUSY_RETRY_MS);
        assertEquals(1, host.snapshots);
        assertEquals("", statusProject().getString("error"));
        assertEquals(0, statusProject().getInt("failures"));
    }

    @Test public void failuresBackOffAndAManualRequestRetriesNow() throws Exception {
        start();
        revision = "2:0";
        provider.failRename = "project.db";
        scheduler.noteChange("one");
        timer.advance(BackupScheduler.QUIET_MS);
        assertEquals(2, host.snapshots);
        assertEquals(1, statusProject().getInt("failures"));
        timer.advance(BackupScheduler.RETRY_MS[0] - 1);
        assertEquals(2, host.snapshots);
        timer.advance(1);
        assertEquals(3, host.snapshots);
        assertEquals(2, statusProject().getInt("failures"));
        timer.advance(BackupScheduler.RETRY_MS[1] - 1);
        assertEquals(3, host.snapshots);
        provider.failRename = null;
        scheduler.request(null, "manual");
        timer.advance(0);
        assertEquals(4, host.snapshots);
        assertEquals(0, statusProject().getInt("failures"));
        assertFalse(statusProject().getBoolean("pending"));
    }

    @Test public void leavingTheAppBacksUpPendingChangesInsideTheJob() throws Exception {
        start();
        revision = "2:0";
        scheduler.noteChange("one");
        timer.advance(5_000);
        assertEquals(0, job.starts);
        List<Boolean> jobDuringBackup = new ArrayList<>();
        host.duringSnapshot = () -> jobDuringBackup.add(job.scheduled);
        scheduler.setVisible(false);
        timer.advance(BackupScheduler.LEAVE_DELAY_MS);
        assertEquals(2, host.snapshots);
        assertEquals(List.of(true), jobDuringBackup);
        assertFalse(job.scheduled);
        assertEquals(1, job.starts);
    }

    @Test public void leavingWithNothingDueRunsNoJob() throws Exception {
        start();
        scheduler.setVisible(false);
        timer.advance(60_000);
        assertEquals(0, job.starts);
        assertEquals(1, host.snapshots);
    }

    // The page saves what it held in memory just after the app leaves.
    @Test public void aSaveJustAfterLeavingIsBackedUpInsideTheJob() throws Exception {
        start();
        scheduler.setVisible(false);
        timer.advance(500);
        assertEquals(0, job.starts);
        revision = "2:0";
        scheduler.noteChange("one");
        timer.advance(0);
        assertTrue(job.scheduled);
        timer.advance(BackupScheduler.HIDDEN_QUIET_MS);
        assertEquals(2, host.snapshots);
        assertFalse(job.scheduled);
    }

    // A long copy holds the backup thread, so the leave asks for the job
    // itself instead of waiting for its turn there.
    @Test public void leavingDuringACopyStartsTheJobAtOnce() throws Exception {
        start();
        revision = "2:0";
        scheduler.noteChange("one");
        host.duringSnapshot = () -> {
            host.duringSnapshot = null;
            scheduler.setVisible(false);
            assertTrue(job.scheduled);
        };
        timer.advance(BackupScheduler.QUIET_MS);
        assertEquals(2, host.snapshots);
        assertEquals(1, job.starts);
        assertFalse(job.scheduled);
    }

    // Coming back and leaving again while a long copy runs: the return waits
    // behind the copy, and neither it nor the copy's end may stop the job
    // that the second leave and the page's save after it need.
    @Test public void returningAndLeavingAgainDuringACopyKeepsTheJob() throws Exception {
        start();
        revision = "2:0";
        scheduler.noteChange("one");
        scheduler.setVisible(false);
        host.duringSnapshot = () -> {
            host.duringSnapshot = null;
            timer.now += 20_000;
            scheduler.setVisible(true);
            scheduler.setVisible(false);
            scheduler.noteChange("one");
        };
        timer.advance(BackupScheduler.LEAVE_DELAY_MS);
        assertEquals(2, host.snapshots);
        assertTrue(job.scheduled);
        int passes = passes();
        List<Boolean> jobDuringCheck = new ArrayList<>();
        host.duringCounter = () -> jobDuringCheck.add(job.scheduled);
        timer.advance(BackupScheduler.HIDDEN_QUIET_MS);
        assertEquals(passes + 1, passes());
        assertFalse(jobDuringCheck.isEmpty());
        assertFalse(jobDuringCheck.contains(false));
        assertFalse(job.scheduled);
        assertEquals(1, job.starts);
    }

    @Test public void comingBackStopsTheJob() throws Exception {
        start();
        revision = "2:0";
        scheduler.noteChange("one");
        scheduler.setVisible(false);
        timer.advance(0);
        assertTrue(job.scheduled);
        scheduler.setVisible(true);
        timer.advance(0);
        assertFalse(job.scheduled);
        // Back on screen, the change waits for the usual quiet period.
        timer.advance(BackupScheduler.LEAVE_DELAY_MS);
        assertEquals(1, host.snapshots);
    }

    @Test public void stoppingBackupsWhileHiddenStopsTheJob() throws Exception {
        start();
        revision = "2:0";
        scheduler.noteChange("one");
        scheduler.setVisible(false);
        timer.advance(0);
        assertTrue(job.scheduled);
        scheduler.disable((result, error) -> {});
        timer.advance(0);
        assertFalse(job.scheduled);
    }

    // A job left from an earlier process has no backup to wait for.
    @Test public void aNewProcessCancelsAJobLeftFromTheLastOne() {
        FakeJob left = new FakeJob();
        left.scheduled = true;
        new BackupScheduler(context, timer, left);
        assertFalse(left.scheduled);
    }

    @Test public void leavingBeforeTheAppIsReadyStartsNoBackup() throws Exception {
        scheduler.noteChange("one");
        scheduler.setVisible(false);
        timer.advance(10 * 60_000);
        assertEquals(0, passes());
        assertEquals(0, host.snapshots);
        assertEquals(0, job.starts);
    }

    // A folder that cannot be reached holds every project back. Leaving the
    // app, and the page's last save just after, must not retry before the
    // hold ends.
    @Test public void leavingDuringAFolderHoldWaitsForTheHold() throws Exception {
        start();
        String tree = context.getSharedPreferences("project-backup", 0).getString("uri", "");
        context.getContentResolver().releasePersistableUriPermission(android.net.Uri.parse(tree),
            android.content.Intent.FLAG_GRANT_READ_URI_PERMISSION | android.content.Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
        revokedTreeId = "primary:Documents";
        revision = "2:0";
        scheduler.noteChange("one");
        timer.advance(BackupScheduler.QUIET_MS);
        assertEquals("reconnect", statusProject().getString("error"));
        int passes = passes();
        scheduler.setVisible(false);
        timer.advance(500);
        revision = "3:0";
        scheduler.noteChange("one");
        timer.advance(BackupScheduler.HIDDEN_QUIET_MS);
        assertEquals(passes, passes());
        // Neither the leave nor the save asks for a job during the hold.
        assertEquals(0, job.starts);
        timer.advance(BackupScheduler.RETRY_MS[0]);
        assertEquals(passes + 1, passes());
        assertFalse(job.scheduled);
    }

    // The wake for a retry while hidden may be more than the job's lookahead
    // away; the pass it starts still runs inside the job.
    @Test public void aRetryWhileHiddenRunsInsideTheJob() throws Exception {
        start();
        revision = "2:0";
        provider.failRename = "project.db";
        scheduler.noteChange("one");
        scheduler.setVisible(false);
        timer.advance(BackupScheduler.LEAVE_DELAY_MS);
        assertEquals(2, host.snapshots);
        assertEquals(1, statusProject().getInt("failures"));
        assertFalse(job.scheduled);
        provider.failRename = null;
        List<Boolean> jobDuringRetry = new ArrayList<>();
        host.duringSnapshot = () -> jobDuringRetry.add(job.scheduled);
        timer.advance(BackupScheduler.RETRY_MS[0]);
        assertEquals(List.of(true), jobDuringRetry);
        assertFalse(statusProject().getBoolean("pending"));
        assertFalse(job.scheduled);
    }

    // Documents on an SD card, as the setup page suggests: backups go to its
    // RouteVN Backups subfolder, which fails differently once the card is out.
    @Test public void aRemovedCardAsksToReconnectTheStorage() throws Exception {
        List<JSONObject> results = new ArrayList<>();
        scheduler.configure(selectFolder(""), false, (result, error) -> results.add(result));
        timer.advance(0);
        assertTrue(results.get(0).getBoolean("configured"));
        start();
        File backupJson = new File(destination, "RouteVN Backups/Project One-one/backup.json");
        assertEquals("1:0", new JSONObject(Files.readString(backupJson.toPath())).getString("changeCounter"));

        provider.removed = true;
        revision = "2:0";
        scheduler.noteChange("one");
        timer.advance(BackupScheduler.QUIET_MS);
        assertEquals("reconnect", statusProject().getString("error"));
        BackupScheduler restarted = new BackupScheduler(context, timer, job);
        timer.advance(0);
        assertEquals("reconnect",
            new JSONObject(restarted.status()).getJSONArray("projects").getJSONObject(0).getString("error"));

        provider.removed = false;
        timer.advance(BackupScheduler.RETRY_MS[0]);
        assertEquals("", statusProject().getString("error"));
        assertEquals("2:0", new JSONObject(Files.readString(backupJson.toPath())).getString("changeCounter"));
    }

    @Test public void changesSurviveAPassCancelledBeforeItChecksThem() throws Exception {
        start();
        revision = "2:0";
        List<Exception> errors = new ArrayList<>();
        host.duringCounter = () -> {
            host.duringCounter = null;
            // A folder change that fails cancels the pass and changes nothing.
            scheduler.configure("content://" + BackupDocumentsProvider.AUTHORITY + "/tree/missing", false,
                (result, error) -> errors.add(error));
        };
        scheduler.noteChange("one");
        timer.advance(BackupScheduler.QUIET_MS);
        assertEquals(1, errors.size());
        assertNotNull(errors.get(0));
        assertEquals(1, host.snapshots);
        timer.advance(BackupScheduler.QUIET_MS);
        assertEquals(2, host.snapshots);
        assertFalse(statusProject().getBoolean("pending"));
    }

    @Test public void changingTheFolderCancelsTheRunningCopyAndStartsAgainThere() throws Exception {
        start();
        revision = "2:1";
        Files.writeString(new File(source, "files/new-asset").toPath(), "media");
        new File(destination, "Second").mkdirs();
        String second = selectFolder("/Second");
        List<JSONObject> results = new ArrayList<>();
        host.duringSnapshot = () -> {
            host.duringSnapshot = null;
            scheduler.configure(second, false, (result, error) -> {
                assertNull(error);
                results.add(result);
            });
        };
        scheduler.noteChange("one");
        timer.advance(BackupScheduler.QUIET_MS);
        assertEquals(1, results.size());
        assertTrue(results.get(0).getBoolean("configured"));
        // The cancelled pass recorded no error and left the old backup as it was.
        assertEquals("1:0", new JSONObject(Files.readString(output("backup.json").toPath())).getString("changeCounter"));
        timer.advance(0);
        ProjectBackup.validateDatabase(new File(destination, "Second/Project One-one/project.db"), "one");
        assertEquals("", statusProject().getString("error"));
        assertTrue(statusProject().getString("backupFolderPath").endsWith("Second/Project One-one"));
    }

    @Test public void stoppingBackupsForgetsStatusButKeepsFiles() throws Exception {
        start();
        List<JSONObject> results = new ArrayList<>();
        scheduler.disable((result, error) -> results.add(result));
        timer.advance(0);
        assertFalse(results.get(0).getBoolean("configured"));
        assertEquals("", statusProject().getString("snapshotAt"));
        ProjectBackup.validateDatabase(output("project.db"), "one");
        revision = "2:0";
        scheduler.noteChange("one");
        timer.advance(10 * 60_000);
        assertEquals(1, host.snapshots);
    }

    @Test public void statusReportsMediaCopyProgress() throws Exception {
        for (int i = 0; i < 3; i++) Files.writeString(new File(source, "files/media-" + i).toPath(), "media " + i);
        start();
        boolean sawProgress = false;
        for (String update : statuses) {
            JSONObject progress = new JSONObject(update).optJSONObject("progress");
            if (progress != null && progress.getInt("total") == 4 + 1) sawProgress = true;
        }
        assertTrue(sawProgress);
        assertFalse(status().has("progress"));
        assertFalse(status().getBoolean("running"));
    }

    @Test public void aDeletedProjectIsForgotten() throws Exception {
        start();
        scheduler.projectDeleted("one");
        timer.advance(0);
        assertEquals(0, status().getJSONArray("projects").length());
        ProjectBackup.validateDatabase(output("project.db"), "one");
    }

    @Test public void retryDelaysStayShortForBusyAndCapAtFiveMinutes() {
        assertEquals(BackupScheduler.BUSY_RETRY_MS, BackupScheduler.retryDelay("busy", 1));
        assertEquals(BackupScheduler.BUSY_RETRY_MS, BackupScheduler.retryDelay("changed", BackupScheduler.BUSY_RETRIES));
        assertEquals(BackupScheduler.RETRY_MS[0], BackupScheduler.retryDelay("busy", BackupScheduler.BUSY_RETRIES + 1));
        assertEquals(BackupScheduler.RETRY_MS[0], BackupScheduler.retryDelay("failed", 1));
        assertEquals(300_000, BackupScheduler.retryDelay("lowSpace", 50));
    }
}
