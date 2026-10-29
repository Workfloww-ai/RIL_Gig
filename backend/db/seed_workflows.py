import os
import sys

# Ensure backend root is in python path
current_dir = os.path.dirname(os.path.abspath(__file__))
backend_dir = os.path.dirname(current_dir)
if backend_dir not in sys.path:
    sys.path.insert(0, backend_dir)

from db.notifications_db import get_pg_connection

DEFAULT_WORKFLOWS = [
    # --- WORKER FLOW (8 Workflows) ---
    {
        "title": "Worker: Job Published Alert",
        "description": "Notifies eligible gig workers when a new gig shift is published and open for booking.",
        "trigger_lifecycle": "JOB_PUBLISHED",
        "category": "WORKER_FLOW",
        "notification_type": "JOB_ALERT",
        "title_template": "⚡ New Job Available: {{ job.title | default: 'Gig Shift' }}",
        "body_template": "A new shift for {{ job.role | default: 'Associate' }} is open at {{ job.store_name | default: 'nearby store' }}. Payout: ₹{{ job.total_payout | default: '1200' }}. Tap to accept!",
        "channels": ["IN_APP", "PUSH"],
        "delivery_policy": "PARALLEL",
        "cooldown_seconds": 300,
        "is_active": True,
    },
    {
        "title": "Worker: Certificate Missing Reminder",
        "description": "Reminds workers to complete necessary skill training before accepting restricted gig jobs.",
        "trigger_lifecycle": "CERTIFICATE_MISSING",
        "category": "WORKER_FLOW",
        "notification_type": "CERTIFICATION_REMINDER",
        "title_template": "📋 Action Required: Complete {{ certificate.category | default: 'Required' }} Training",
        "body_template": "Hi {{ subscriber.first_name | default: 'there' }}, to book {{ job.title | default: 'shifts' }}, complete your mandatory {{ certificate.category | default: 'operations' }} training module.",
        "channels": ["IN_APP", "PUSH", "EMAIL"],
        "delivery_policy": "PARALLEL",
        "cooldown_seconds": 86400,
        "is_active": True,
    },
    {
        "title": "Worker: Job Acceptance Confirmation",
        "description": "Confirms booking when worker accepts a gig shift.",
        "trigger_lifecycle": "JOB_ACCEPTED",
        "category": "WORKER_FLOW",
        "notification_type": "JOB_CONFIRMATION",
        "title_template": "🎉 Shift Confirmed: {{ job.title | default: 'Gig Shift' }}",
        "body_template": "You are confirmed for {{ job.title | default: 'your shift' }} on {{ job.date | default: 'upcoming date' }} at {{ job.store_name | default: 'store' }}. Arrive 10 minutes early for check-in!",
        "channels": ["IN_APP", "PUSH"],
        "delivery_policy": "PARALLEL",
        "cooldown_seconds": 0,
        "is_active": True,
    },
    {
        "title": "Worker: Job Shift Completed",
        "description": "Sent when worker completes shift checkout.",
        "trigger_lifecycle": "JOB_COMPLETED",
        "category": "WORKER_FLOW",
        "notification_type": "JOB_COMPLETED",
        "title_template": "✅ Shift Completed: {{ job.title | default: 'Gig Shift' }}",
        "body_template": "Great work completing your shift at {{ job.store_name | default: 'store' }}! Your attendance has been approved and payout submitted.",
        "channels": ["IN_APP", "PUSH"],
        "delivery_policy": "PARALLEL",
        "cooldown_seconds": 0,
        "is_active": True,
    },
    {
        "title": "Worker: Certificate Generated",
        "description": "Notifies worker when a new certificate is earned and available in their profile.",
        "trigger_lifecycle": "CERTIFICATE_GENERATED",
        "category": "WORKER_FLOW",
        "notification_type": "CERTIFICATE_AVAILABLE",
        "title_template": "🏆 Certificate Ready: {{ certificate.title | default: 'Store Certification' }}",
        "body_template": "Congratulations {{ subscriber.first_name | default: 'there' }}! Your certificate for {{ certificate.category | default: 'skill' }} has been issued and added to your profile.",
        "channels": ["IN_APP", "PUSH", "EMAIL"],
        "delivery_policy": "PARALLEL",
        "cooldown_seconds": 0,
        "is_active": True,
    },
    {
        "title": "Worker: Feedback Submitted by Store Manager",
        "description": "Notifies worker of feedback and rating received from the Store Manager.",
        "trigger_lifecycle": "FEEDBACK_SUBMITTED",
        "category": "WORKER_FLOW",
        "notification_type": "FEEDBACK_RECEIVED",
        "title_template": "⭐ Store Manager Rated You {{ feedback.rating | default: '5' }}/5 Stars!",
        "body_template": "Manager at {{ feedback.store_name | default: 'the store' }} left feedback: \"{{ feedback.comments | default: 'Great work on the shift!' }}\".",
        "channels": ["IN_APP", "PUSH"],
        "delivery_policy": "PARALLEL",
        "cooldown_seconds": 0,
        "is_active": True,
    },
    {
        "title": "Worker: Payment Cleared",
        "description": "Sent when shift earnings are approved and cleared for payout.",
        "trigger_lifecycle": "PAYMENT_CLEARED",
        "category": "WORKER_FLOW",
        "notification_type": "PAYMENT_CLEARED",
        "title_template": "💰 Payout Cleared: ₹{{ payment.amount | default: '1000' }}",
        "body_template": "Your payout of ₹{{ payment.amount | default: '1000' }} for {{ job.title | default: 'shift' }} has been approved and cleared for bank transfer.",
        "channels": ["IN_APP", "PUSH"],
        "delivery_policy": "PARALLEL",
        "cooldown_seconds": 0,
        "is_active": True,
    },
    {
        "title": "Worker: Payment Processed Successfully",
        "description": "Sent when payout bank transfer completes successfully.",
        "trigger_lifecycle": "PAYMENT_PROCESSED",
        "category": "WORKER_FLOW",
        "notification_type": "PAYMENT_PROCESSED",
        "title_template": "🏦 Payment Transferred: ₹{{ payment.amount | default: '1000' }}",
        "body_template": "₹{{ payment.amount | default: '1000' }} was successfully credited to your bank account. Transaction ID: {{ payment.transaction_id | default: 'SUCCESS' }}.",
        "channels": ["IN_APP", "PUSH", "EMAIL"],
        "delivery_policy": "PARALLEL",
        "cooldown_seconds": 0,
        "is_active": True,
    },

    # --- STORE MANAGER FLOW (7 Workflows) ---
    {
        "title": "Store Manager: Job Request Submitted",
        "description": "Confirms to Store Manager that their gig shift request was submitted.",
        "trigger_lifecycle": "SM_JOB_REQUEST_SUBMITTED",
        "category": "STORE_MANAGER_FLOW",
        "notification_type": "SM_REQUEST_CONFIRMATION",
        "title_template": "📝 Job Request Submitted: {{ job.title | default: 'Staff Request' }}",
        "body_template": "Your staff requirement for {{ job.role | default: 'Associate' }} at {{ job.store_name | default: 'your store' }} has been submitted for Admin approval.",
        "channels": ["IN_APP", "PUSH"],
        "delivery_policy": "PARALLEL",
        "cooldown_seconds": 0,
        "is_active": True,
    },
    {
        "title": "Store Manager: Job Approved",
        "description": "Notifies Store Manager when Admin approves the gig job request.",
        "trigger_lifecycle": "SM_JOB_APPROVED",
        "category": "STORE_MANAGER_FLOW",
        "notification_type": "SM_REQUEST_APPROVED",
        "title_template": "✅ Job Approved: {{ job.title | default: 'Staff Request' }}",
        "body_template": "Your job request for {{ job.title | default: 'shift' }} was approved by Admin and published to eligible workers.",
        "channels": ["IN_APP", "PUSH"],
        "delivery_policy": "PARALLEL",
        "cooldown_seconds": 0,
        "is_active": True,
    },
    {
        "title": "Store Manager: Worker Accepted Job",
        "description": "Notifies Store Manager with worker details when a gig worker accepts the shift.",
        "trigger_lifecycle": "SM_WORKER_ACCEPTED_JOB",
        "category": "STORE_MANAGER_FLOW",
        "notification_type": "SM_WORKER_ASSIGNED",
        "title_template": "👤 Worker Assigned: {{ worker.name | default: 'Gig Worker' }}",
        "body_template": "{{ worker.name | default: 'A worker' }} accepted your shift for {{ job.title | default: 'gig' }} at {{ job.store_name | default: 'store' }}. Phone: {{ worker.phone | default: 'N/A' }}.",
        "channels": ["IN_APP", "PUSH"],
        "delivery_policy": "PARALLEL",
        "cooldown_seconds": 0,
        "is_active": True,
    },
    {
        "title": "Store Manager: Job Started (OTP Verified)",
        "description": "Notifies Store Manager when worker verifies check-in OTP and begins work.",
        "trigger_lifecycle": "SM_JOB_STARTED",
        "category": "STORE_MANAGER_FLOW",
        "notification_type": "SM_SHIFT_STARTED",
        "title_template": "🟢 Shift Started: {{ worker.name | default: 'Worker' }} Clocked In",
        "body_template": "{{ worker.name | default: 'Worker' }} has verified OTP and checked in for {{ job.title | default: 'shift' }} at {{ job.store_name | default: 'store' }}.",
        "channels": ["IN_APP", "PUSH"],
        "delivery_policy": "PARALLEL",
        "cooldown_seconds": 0,
        "is_active": True,
    },
    {
        "title": "Store Manager: Job Nearing Completion",
        "description": "Reminds Store Manager 30 minutes before shift scheduled end time.",
        "trigger_lifecycle": "SM_JOB_NEARING_COMPLETION",
        "category": "STORE_MANAGER_FLOW",
        "notification_type": "SM_SHIFT_REMINDER",
        "title_template": "⏳ Shift Ending in 30 Mins: {{ worker.name | default: 'Worker' }}",
        "body_template": "{{ worker.name | default: 'Worker' }}'s shift for {{ job.title | default: 'gig' }} ends at {{ job.end_time | default: 'scheduled time' }}. Prepare for handover.",
        "channels": ["IN_APP", "PUSH"],
        "delivery_policy": "PARALLEL",
        "cooldown_seconds": 1800,
        "is_active": True,
    },
    {
        "title": "Store Manager: Job Completed & Feedback Prompt",
        "description": "Notifies Store Manager when worker checks out and prompts for performance rating.",
        "trigger_lifecycle": "SM_JOB_COMPLETED",
        "category": "STORE_MANAGER_FLOW",
        "notification_type": "SM_SHIFT_COMPLETED",
        "title_template": "🏁 Shift Completed: Rate {{ worker.name | default: 'Worker' }}",
        "body_template": "{{ worker.name | default: 'Worker' }} checked out of {{ job.title | default: 'shift' }}. Please submit attendance confirmation & rating.",
        "channels": ["IN_APP", "PUSH"],
        "delivery_policy": "PARALLEL",
        "cooldown_seconds": 0,
        "is_active": True,
    },
    {
        "title": "Store Manager: Operational Announcement",
        "description": "Broadcasts operational guidelines and platform updates to Store Managers.",
        "trigger_lifecycle": "SM_GENERAL_UPDATE",
        "category": "STORE_MANAGER_FLOW",
        "notification_type": "SM_ANNOUNCEMENT",
        "title_template": "📢 Store Update: {{ announcement.title | default: 'Operational Notice' }}",
        "body_template": "{{ announcement.message | default: 'Please check your portal for new operational instructions and updates.' }}",
        "channels": ["IN_APP", "PUSH", "EMAIL"],
        "delivery_policy": "PARALLEL",
        "cooldown_seconds": 3600,
        "is_active": True,
    },
]

def seed_workflows():
    conn = get_pg_connection()
    if not conn:
        print("[ERROR] Could not connect to PostgreSQL database.")
        return

    seeded_count = 0
    updated_count = 0

    try:
        with conn.cursor() as cur:
            for wf in DEFAULT_WORKFLOWS:
                cur.execute("""
                    SELECT id FROM public.notification_workflows
                    WHERE trigger_lifecycle = %s
                    LIMIT 1
                """, (wf["trigger_lifecycle"],))
                row = cur.fetchone()

                if row:
                    # Update existing workflow definition
                    cur.execute("""
                        UPDATE public.notification_workflows
                        SET title = %s,
                            description = %s,
                            category = %s,
                            notification_type = %s,
                            title_template = %s,
                            body_template = %s,
                            channels = %s,
                            delivery_policy = %s,
                            cooldown_seconds = %s,
                            is_active = %s,
                            updated_at = NOW()
                        WHERE id = %s
                    """, (
                        wf["title"],
                        wf["description"],
                        wf["category"],
                        wf["notification_type"],
                        wf["title_template"],
                        wf["body_template"],
                        wf["channels"],
                        wf["delivery_policy"],
                        wf["cooldown_seconds"],
                        wf["is_active"],
                        row[0]
                    ))
                    updated_count += 1
                else:
                    cur.execute("""
                        INSERT INTO public.notification_workflows (
                            title,
                            description,
                            trigger_lifecycle,
                            category,
                            notification_type,
                            title_template,
                            body_template,
                            channels,
                            delivery_policy,
                            cooldown_seconds,
                            is_active
                        ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                    """, (
                        wf["title"],
                        wf["description"],
                        wf["trigger_lifecycle"],
                        wf["category"],
                        wf["notification_type"],
                        wf["title_template"],
                        wf["body_template"],
                        wf["channels"],
                        wf["delivery_policy"],
                        wf["cooldown_seconds"],
                        wf["is_active"]
                    ))
                    seeded_count += 1
            conn.commit()
            print(f"[SUCCESS] Seeded {seeded_count} new workflows, updated {updated_count} existing workflows.")
    finally:
        conn.close()

if __name__ == "__main__":
    seed_workflows()
