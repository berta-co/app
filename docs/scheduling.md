# Sending Messages System Design

## PG tables:
- device
    device_id
    paired
- schedule
    schedule_id
    device_id
    paused
    completed               no next run exists
- run_at
    run_at_id primary key
    schedule_id             empty for a one-time message
    device_id               one-time message only
    contact_id              one-time message only
    at
    recipient               name and phone as sent, empty until the send
    body                    the text as sent; for a one-time message, set when it is created
    unique (schedule_id, at)
    index (at)
- sent                      (the result of a run; a run without one is "pending")
    run_at_id primary key   no foreign key: the row outlives the run and the schedule
    user_id
    status                  sent | failed | missed
    error
    created_at

## Worker:
A worker maintains an LRU pool of connected devices, pair new devices and send the actual messages.
It has 2 API endpoints:
1. Queue: a private, signed HTTP POST that queues a run in memory by its run_at_id, with its device and
   time. Only the app and the planner can call it.
2. Pair: a public WebSocket to pair a new device

when message exit the queue:
1. Call the should_send function (see below) and drop the message if it returns false. If the reason is
   credits, the daily limit or an unpaired device, first record it as failed with that reason.
2. resolve the actual message (template, recipients, etc) using the schedule_id, or take it from a
   one-time message's run. On an error here record nothing: the planner pushes it again.
3. connect the device. If that fails, record nothing: the planner pushes it again.
4. send the message and wait for a response (with a timeout). In one transaction write the status to
   sent (it replaces a "missed" status) and the recipient and body to the run_at row, if it still exists.

Queue rules:
1. run_at_id is unique in the queue. Pushing it again replaces the waiting entry; while that run is
   being processed, the push is ignored.
2. a run is being processed until its result is written (or it is dropped). If the write fails, retry
   the write, never the send.
3. one run at a time per device, oldest first, with a random pause of 2-6 s after each send
4. at most as many devices send at once as the pool holds; only an idle device is evicted

## Should Send:
This function checks all the conditions that affects if a queued message should be sent or not.
1. check if run_at_id still exists
2. check if user has enough credits
3. check if user has enough daily limit
4. check paused flag in the schedule table
5. check that run_at_id has no sent row
6. check that it is at most 1 hour late
7. check that the device is paired

A one-time message has no paused flag to check; its device is the run's own.

## Planning a schedule:
In one transaction:
1. lock the schedule row (SELECT ... FOR UPDATE)
2. stop if the schedule is gone, completed, paused, its device is unpaired, or it already has a future
   run_at
3. calculate the next run_at from the locked row and insert it. If there is none, set completed.
   (A rule that cannot be calculated also sets completed, and alerts the owner of the app.)

## Planner:
A DO job that runs every 15 minutes and:
1. selects all schedule rows that are not completed, not paused, have a paired device and do not have
   a run_at in the future
2. plans each one (see Planning a schedule); a failure does not stop the others
3. record as missed every pending run_at row with `at` between 7 days and 1 hour ago
4. push to the worker queue, with run_at_id, every pending run_at row: no sent row, and `at` between
   1 hour ago and 45 minutes (3 * 15) from now

## Retries:
Only what certainly was not sent is retried: errors before sending, such as the database or connecting
the device. The run stays pending and the planner pushes it again, until it is 1 hour late.
A message that was handed to WhatsApp is never sent again: a rejection or no response is recorded as
failed. A logged out device is recorded as failed.
    
## User Actions:
Each action on an existing schedule is one transaction that first locks the schedule row.
Messages are queued in the worker only after the commit.
An edit (and a create) first takes the per-user limits lock, then the schedule row.

send one-time message:
1. check credits, the daily limit and that the device is paired; refuse otherwise
2. insert a run_at row due now, with no schedule
3. queue the message in worker with run_at_id

change timezone:
1. save the new timezone. Pending runs keep their time; the new zone applies from the next planned run.

create new schedule:
1. insert the schedule and plan it (see Planning a schedule)
2. queue the new run in worker, if there is one
edit existing schedule:
1. delete all pending run_at rows for this schedule
2. set completed = false
3. plan the schedule
4. queue the new run in worker, if there is one
delete existing schedule:
1. delete the schedule and its run_at rows (their sent rows stay)
pause existing schedule:
1. set paused = true in the schedule table
2. delete all pending run_at rows for this schedule
resume existing schedule (nothing happens if it is not paused):
1. set paused = false in the schedule table
2. delete all pending run_at rows for this schedule
3. plan the schedule
4. queue the new run in worker, if there is one
delete contact, template or device:
1. delete its schedules, as in "delete existing schedule"


## Charging:
Users could send for free if deleting a schedule deleted the record of its messages. So sent rows are
never deleted with a schedule. Credits used = the user's rows with status "sent"; the daily limit
counts those of the last 24 hours.

## App redeploy:
Only one worker may connect devices and send: the one holding the sender lock (a PostgreSQL advisory
lock on its own connection, freed by the database if the worker dies).
1. the new worker starts and waits for the lock
2. on SIGTERM the old worker starts no new send, finishes and records the sends in progress (up to 90 s),
   saves the device keys, closes the connections and releases the lock
3. once it has the lock, the new worker loads all pending run_at rows (as in Planner step 4)
4. a worker that loses the lock stops sending


## Other Scenarios:

### Credits Running Out:
1. Pause all schedules (the same steps as "pause existing schedule") when should_send finds no credits,
   or a send uses the last one
2. When the user buys more credits, they are responsible for resuming the schedules.
   Messages missed while paused are not sent.

### Device Logged Out:
1. mark the device unpaired and email its owner, once
2. its schedules are not paused: planned runs are recorded as failed, and no new ones are planned
3. when the device is paired again, plan its schedules and queue them. Missed messages are not sent.
4. a dropped connection is not a logout: nothing changes (see Retries)

### One-Time Messages:
1. pausing schedules does not touch them. Without credits they are recorded as failed.
2. deleting the contact or the device deletes the run, as with schedules


## Q&A:
Messages are sent on time?
Normally within seconds. They can be late:
- a push from a user action fails: the planner repeats it within 15 minutes
- the device cannot connect: tried again on each planner run (every 15 minutes)
- many messages from one device: about 10 a minute
- during a deploy: up to about 90 s

More than 1 hour late, a message is not sent and is recorded as missed.


Can a schedule be locked (i.e. never gets sent) ?
Not by a stuck run: planning only looks for a future run. A schedule stops when it is paused or
completed, or its device is unpaired. A bug in the date calculation could mark it completed by
mistake; editing it brings it back.
A single message can be lost: it is recorded as failed or missed, except in the cases below.

What are the known issues?
Duplicates:
- moving the timezone west can send the next occurrence of each schedule twice (accepted)
- the worker dies after sending and before writing the result
- the result cannot be written and the worker restarts
- the worker loses the sender lock during a send, or a send outlasts the 90 s drain

Lost without a record:
- the planner is down for longer than the time between two occurrences
- pending runs removed by pause or edit, including the pause when credits run out

Other:
- a run that is already planned is still sent at the old time after a timezone change
- parallel sends of one user can pass the credit or daily limit slightly
- one worker only: the number of connected devices limits throughput

What is the code complexity?
Moderate to low, probably about half of today's sending code (an estimate). The delicate parts are
keeping the memory queue in step with the table, the sender lock and the WhatsApp connections.

What is the compute load?
Small. Each message needs a few indexed queries; the real cost is the WhatsApp connections and their
memory. Each planner run plans only schedules without a future run, and pushes each pending run about
3 times. Credits are counted from sent rows, which needs an index on (user_id, status, created_at).
