/* LEGACY BACK-COMPAT - to be removed. A scheduled job's run is job.scheduledFor,
   metadata on the job itself. Before that existed the scheduler wrote it as a
   property named "scheduledFor", and apps read it with
   job.properties.get("scheduledFor"), so the scheduler still writes that
   property as well, and every state machine accepts it without it being
   declared in the data schema. Remove both at the next major version, once
   apps read job.scheduledFor. */
const LEGACY_SCHEDULED_FOR_PROPERTY = "scheduledFor";

export { LEGACY_SCHEDULED_FOR_PROPERTY };
