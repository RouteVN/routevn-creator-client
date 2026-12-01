package com.routevn.creator;

import static org.junit.Assert.*;
import static org.robolectric.Shadows.shadowOf;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.job.JobInfo;
import android.app.job.JobScheduler;
import android.content.ComponentName;
import android.content.Context;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import org.junit.After;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.annotation.Config;

@RunWith(RobolectricTestRunner.class)
@Config(sdk = 35)
public class BackupJobTest {
    private final Context context = RuntimeEnvironment.getApplication();
    private final JobScheduler jobs = context.getSystemService(JobScheduler.class);

    @After public void cancel() { BackupJob.cancel(context); }

    private JobInfo pending() { return jobs.getPendingJob(BackupJob.JOB_ID); }

    // A foreground service would need a notification and a Play Console
    // declaration; the job needs neither.
    @Test public void theAppDeclaresTheJobAndNoForegroundService() throws Exception {
        PackageManager packages = context.getPackageManager();
        PackageInfo info = packages.getPackageInfo(context.getPackageName(),
            PackageManager.GET_PERMISSIONS | PackageManager.GET_SERVICES);
        for (String permission : info.requestedPermissions == null ? new String[0] : info.requestedPermissions) {
            assertFalse(permission, permission.startsWith("android.permission.FOREGROUND_SERVICE"));
        }
        for (ServiceInfo service : info.services == null ? new ServiceInfo[0] : info.services) {
            assertEquals(service.name, 0, service.getForegroundServiceType());
        }
        ServiceInfo job = packages.getServiceInfo(new ComponentName(context, BackupJob.class), 0);
        assertEquals("android.permission.BIND_JOB_SERVICE", job.permission);
        assertFalse(job.exported);
    }

    @Test public void android12AndLaterAskForAnExpeditedJob() {
        BackupJob.schedule(context);
        JobInfo job = pending();
        assertNotNull(job);
        assertTrue(job.isExpedited());
        assertEquals(BackupJob.class.getName(), job.getService().getClassName());
        assertFalse(job.isPersisted());
    }

    @Test public void withoutExpeditedQuotaItAsksForAnOrdinaryJob() {
        shadowOf(jobs).failExpeditedJob(true);
        BackupJob.schedule(context);
        JobInfo job = pending();
        assertNotNull(job);
        assertFalse(job.isExpedited());
    }

    // Android 9 refuses a job without a constraint.
    @Test @Config(sdk = 28)
    public void beforeAndroid12ItAsksForAnOrdinaryJobAtOnce() {
        BackupJob.schedule(context);
        JobInfo job = pending();
        assertNotNull(job);
        assertEquals(0, job.getMaxExecutionDelayMillis());
        assertEquals(0, job.getMinLatencyMillis());
    }

    @Test public void cancellingDropsTheJob() {
        BackupJob.schedule(context);
        BackupJob.cancel(context);
        assertNull(pending());
    }

    @Test public void theJobRunsOnlyWhileABackupWantsIt() {
        BackupJob service = Robolectric.buildService(BackupJob.class).create().get();
        // A process started only for a job left from an earlier one.
        assertFalse(service.onStartJob(null));
        BackupJob.schedule(context);
        assertTrue(service.onStartJob(null));
        // Android stopped it early: run again later.
        assertTrue(service.onStopJob(null));
        assertTrue(service.onStartJob(null));
        BackupJob.cancel(context);
        assertFalse(service.onStopJob(null));
    }

    @Test public void theOldServicesNotificationChannelIsRemoved() {
        NotificationManager notifications = context.getSystemService(NotificationManager.class);
        notifications.createNotificationChannel(new NotificationChannel(
            BackupJob.OLD_NOTIFICATION_CHANNEL, "Project backups", NotificationManager.IMPORTANCE_LOW));
        BackupJob.removeOldNotificationChannel(context);
        assertNull(notifications.getNotificationChannel(BackupJob.OLD_NOTIFICATION_CHANNEL));
    }
}
