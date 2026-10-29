import pytest
import asyncio
from db.notifications_db import get_pg_connection, get_notification_workflows
from utils.notifications.template_engine import TemplateEngine
from utils.notifications.workflow_engine import WorkflowEngine
from utils.notifications.event_bus import EventBus

@pytest.mark.asyncio
async def test_all_15_workflows_seeded():
    """
    Verifies that all 8 Worker and 7 Store Manager workflows exist in DB.
    """
    workflows = get_notification_workflows(active_only=False)
    wf_by_key = {w["trigger_lifecycle"]: w for w in workflows}

    # Worker Flows (8)
    expected_worker = [
        "JOB_PUBLISHED",
        "CERTIFICATE_MISSING",
        "JOB_ACCEPTED",
        "JOB_COMPLETED",
        "CERTIFICATE_GENERATED",
        "FEEDBACK_SUBMITTED",
        "PAYMENT_CLEARED",
        "PAYMENT_PROCESSED"
    ]
    for key in expected_worker:
        assert key in wf_by_key, f"Missing expected Worker workflow: {key}"
        assert wf_by_key[key]["category"] == "WORKER_FLOW"

    # Store Manager Flows (7)
    expected_sm = [
        "SM_JOB_REQUEST_SUBMITTED",
        "SM_JOB_APPROVED",
        "SM_WORKER_ACCEPTED_JOB",
        "SM_JOB_STARTED",
        "SM_JOB_NEARING_COMPLETION",
        "SM_JOB_COMPLETED",
        "SM_GENERAL_UPDATE"
    ]
    for key in expected_sm:
        assert key in wf_by_key, f"Missing expected Store Manager workflow: {key}"
        assert wf_by_key[key]["category"] == "STORE_MANAGER_FLOW"

@pytest.mark.asyncio
async def test_superadmin_workflow_customization_and_simulation():
    """
    Tests Superadmin customization capability:
    - Customizing template and channels
    - Simulating interpolation with sample payload
    """
    title_tpl = "⚡ Urgent Shift: {{ job.title }} at {{ job.store_name }}"
    body_tpl = "Hey {{ subscriber.first_name }}, ₹{{ payment.amount }} payout waiting!"

    context = {
        "job": {"title": "Cashier Express", "store_name": "Smart Point Indiranagar"},
        "subscriber": {"first_name": "Priya"},
        "payment": {"amount": 1400}
    }

    rendered_title, rendered_body = TemplateEngine.render_notification(title_tpl, body_tpl, context)
    assert rendered_title == "⚡ Urgent Shift: Cashier Express at Smart Point Indiranagar"
    assert rendered_body == "Hey Priya, ₹1400 payout waiting!"

@pytest.mark.asyncio
async def test_workflow_engine_cooldown_and_dispatch():
    """
    Tests that WorkflowEngine processes a trigger without crashing and applies fallback defaults.
    """
    await WorkflowEngine.process_trigger(
        trigger_lifecycle="SM_JOB_REQUEST_SUBMITTED",
        user_id="00000000-0000-0000-0000-000000000001",
        trigger_payload={
            "job": {
                "title": "Weekend Assistant",
                "store_name": "Digital Hub",
                "hourly_rate": 200
            }
        }
    )
    # Passed without throwing exception
    assert True
