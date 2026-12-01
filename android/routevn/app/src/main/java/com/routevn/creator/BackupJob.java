package com.routevn.creator;

import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;
import android.os.Build;
import android.util.Log;
import androidx.core.app.NotificationManagerCompat;

/**
 * Keeps the process running while a backup finishes after the app leaves the
 * screen. {@link BackupScheduler} asks for it only while the app is hidden and
 * a backup is running or due, and cancels it when that work is done. The
 * backup itself runs on the scheduler's thread; this job only tells Android
 * that the process is still working.
 *
 * Android 12 and later run it as an expedited job: it starts within seconds,
 * shows no notification, and needs no foreground service. Android limits how
 * long such jobs may run; when it stops this one early, the backup continues
 * while the process lives, the job asks to run again while it is still wanted,
 * and the next launch finishes anything left. Earlier versions run it as an
 * ordinary job, as soon as possible.
 */
public final class BackupJob extends JobService {
    static final int JOB_ID = 3107;
    private static final String TAG = "RouteVNBackup";
    // The foreground service that this job replaced posted to this channel.
    static final String OLD_NOTIFICATION_CHANNEL = "project-backups";

    // False in a process that Android started only to run a job left from
    // an earlier one: no backup is running there.
    private static volatile boolean wanted;
    // Held while the job runs, so Android does not treat it as abandoned.
    private static JobParameters running;

    /** Any thread. Asks Android to run the job; it keeps running until {@link #cancel}. */
    static void schedule(Context context) {
        wanted = true;
        JobScheduler jobs = context.getSystemService(JobScheduler.class);
        JobInfo.Builder builder = new JobInfo.Builder(JOB_ID, new ComponentName(context, BackupJob.class));
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            builder.setExpedited(true);
            if (jobs.schedule(builder.build()) == JobScheduler.RESULT_SUCCESS) return;
            // Out of expedited-job quota: run as an ordinary job when Android allows.
            builder.setExpedited(false);
        } else {
            // Older versions refuse a job without a constraint (Android 9 does);
            // this one only asks to run at once.
            builder.setOverrideDeadline(0);
        }
        if (jobs.schedule(builder.build()) != JobScheduler.RESULT_SUCCESS) {
            Log.w(TAG, "Android refused the backup job; the backup still runs while the process lives");
        }
    }

    /** Any thread. Stops the job if it runs, and drops it if it waits to run. */
    static void cancel(Context context) {
        wanted = false;
        context.getSystemService(JobScheduler.class).cancel(JOB_ID);
    }

    /** Removes the notification channel of the foreground service this job replaced. */
    static void removeOldNotificationChannel(Context context) {
        NotificationManagerCompat.from(context).deleteNotificationChannel(OLD_NOTIFICATION_CHANNEL);
    }

    @Override
    public boolean onStartJob(JobParameters params) {
        if (!wanted) return false;
        running = params;
        return true;
    }

    @Override
    public boolean onStopJob(JobParameters params) {
        if (running == params) running = null;
        // Android stopped it early, for example at its time limit: run again
        // later while the backup still needs it. A cancel ignores this.
        return wanted;
    }
}
