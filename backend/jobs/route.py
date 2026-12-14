from fastapi import APIRouter, HTTPException, Depends, status
from typing import Dict, Any, Optional
from .schemas import JobRequestCreate, JobRequestResponse, JobResponse, JobRoleResponse, AvailableJobsResponse, AcceptJobResponse, MyAcceptedJobsResponse, AcceptedJobResponse, CompleteJobRequest, ExtendJobRequest, RespondExtensionRequest
from db.jobs_db import create_job_request, get_all_jobs
from db.finance_db import create_payment_record
from utils.jwt_auth import get_current_user
from utils.supabase_client import supabase
from utils.notifications.event_bus import EventBus
import datetime as _dt_module

logger = logging.getLogger("JobsRoute")

def get_ist_now():
    return _dt_module.datetime.now(_dt_module.timezone(_dt_module.timedelta(hours=5, minutes=30)))

def get_ist_now_naive():
    return get_ist_now().replace(tzinfo=None)

router = APIRouter()

@router.get("/store-categories")
async def fetch_store_categories(user_id: str = Depends(get_current_user)):
    """
    Fetches the allowed job categories for the logged-in store manager's assigned store.
    If the store has an assigned domain (e.g. Technical), only returns categories in that domain!
    """
    try:
        assignment_resp = supabase.table("user_store_assignment").select("store_id").eq("user_id", user_id).limit(1).execute()
        if not assignment_resp.data:
            try:
                cats_resp = supabase.table("job_categories").select("category_id, name, domain_id, is_active").order("name").execute()
                cats_data = [
                    {
                        "category_id": c["category_id"],
                        "name": c["name"],
                        "domain_id": c.get("domain_id"),
                        "is_active": c.get("is_active") is not False
                    }
                    for c in (cats_resp.data or [])
                ]
            except Exception:
                cats_resp = supabase.table("job_categories").select("category_id, name, domain_id").order("name").execute()
                cats_data = [
                    {
                        "category_id": c["category_id"],
                        "name": c["name"],
                        "domain_id": c.get("domain_id"),
                        "is_active": True
                    }
                    for c in (cats_resp.data or [])
                ]
            return {"categories": cats_data, "domain_name": "General"}

        store_id = assignment_resp.data[0]["store_id"]
        store_resp = supabase.table("stores").select("store_id, store_name, domain_id").eq("store_id", store_id).single().execute()
        store_data = store_resp.data or {}
        store_domain_id = store_data.get("domain_id")

        domain_name = "General"
        if store_domain_id:
            try:
                dom_resp = supabase.table("job_domains").select("name, is_active").eq("domain_id", store_domain_id).single().execute()
                dom_data = dom_resp.data or {}
                if dom_data.get("is_active") is False:
                    # Domain is inactive: neither domain nor its categories can be chosen
                    return {
                        "store_id": store_id,
                        "store_name": store_data.get("store_name"),
                        "domain_id": store_domain_id,
                        "domain_name": dom_data.get("name", "Inactive Domain"),
                        "categories": []
                    }
                domain_name = dom_data.get("name", "General")
            except Exception:
                dom_resp = supabase.table("job_domains").select("name").eq("domain_id", store_domain_id).single().execute()
                domain_name = dom_resp.data.get("name", "General") if dom_resp.data else "General"

            try:
                cats_resp = supabase.table("job_categories").select("category_id, name, domain_id, is_active").eq("domain_id", store_domain_id).order("name").execute()
                cats_list = [
                    {
                        "category_id": c["category_id"],
                        "name": c["name"],
                        "domain_id": c.get("domain_id"),
                        "is_active": c.get("is_active") is not False
                    }
                    for c in (cats_resp.data or [])
                ]
            except Exception:
                cats_resp = supabase.table("job_categories").select("category_id, name, domain_id").eq("domain_id", store_domain_id).order("name").execute()
                cats_list = [
                    {
                        "category_id": c["category_id"],
                        "name": c["name"],
                        "domain_id": c.get("domain_id"),
                        "is_active": True
                    }
                    for c in (cats_resp.data or [])
                ]
        else:
            try:
                doms_resp = supabase.table("job_domains").select("domain_id, is_active").execute()
                active_dom_ids = {d["domain_id"] for d in (doms_resp.data or []) if d.get("is_active") is not False}
                cats_resp = supabase.table("job_categories").select("category_id, name, domain_id, is_active").order("name").execute()
                cats_list = [
                    {
                        "category_id": c["category_id"],
                        "name": c["name"],
                        "domain_id": c.get("domain_id"),
                        "is_active": c.get("is_active") is not False
                    }
                    for c in (cats_resp.data or [])
                    if c.get("domain_id") in active_dom_ids
                ]
            except Exception:
                cats_resp = supabase.table("job_categories").select("category_id, name, domain_id").order("name").execute()
                cats_list = [
                    {
                        "category_id": c["category_id"],
                        "name": c["name"],
                        "domain_id": c.get("domain_id"),
                        "is_active": True
                    }
                    for c in (cats_resp.data or [])
                ]

        return {
            "store_id": store_id,
            "store_name": store_data.get("store_name"),
            "domain_id": store_domain_id,
            "domain_name": domain_name,
            "categories": cats_list
        }
    except Exception as e:
        try:
            cats_resp = supabase.table("job_categories").select("category_id, name, domain_id, is_active").order("name").execute()
            cats_data = [
                {
                    "category_id": c["category_id"],
                    "name": c["name"],
                    "domain_id": c.get("domain_id"),
                    "is_active": c.get("is_active") is not False
                }
                for c in (cats_resp.data or [])
            ]
        except Exception:
            cats_resp = supabase.table("job_categories").select("category_id, name, domain_id").order("name").execute()
            cats_data = [
                {
                    "category_id": c["category_id"],
                    "name": c["name"],
                    "domain_id": c.get("domain_id"),
                    "is_active": True
                }
                for c in (cats_resp.data or [])
            ]
        return {"categories": cats_data, "domain_name": "General"}

@router.get("/roles", response_model=list[JobRoleResponse])
async def fetch_available_job_roles(category_id: Optional[str] = None, limit: int = 100, offset: int = 0, user_id: str = Depends(get_current_user)):
    """
    Fetches available job roles, optionally filtered by category_id.
    """
    try:
        jobs = get_all_jobs(limit=limit, offset=offset, category_id=category_id)
        return jobs
    except Exception as e:
        logger.error(f"Error fetching job roles for category_id={category_id}: {e}")
        return []

@router.post("/", response_model=JobRequestResponse, status_code=status.HTTP_201_CREATED)
async def raise_job_request(
    request: JobRequestCreate,
    user_id: str = Depends(get_current_user)
):
    """
    Endpoint for a store manager to raise a manpower request.
    The store_manager's user_id is extracted from the JWT token.
    """
    # Convert request to dict, ensuring date/time are stringified
    request_data = request.model_dump(mode='json')
    
    # Call the database function
    created_request = create_job_request(user_id=user_id, request_data=request_data)
    
    # Trigger Event: Store Manager Flow 1 (SM_JOB_REQUEST_SUBMITTED)
    try:
        req_id = str(created_request.get("request_id") or "")
        job_info = created_request.get("jobs") or {}
        store_info = created_request.get("stores") or {}
        EventBus.publish_event(
            event_name="SM_JOB_REQUEST_SUBMITTED",
            user_id=user_id,
            payload={
                "job": {
                    "id": req_id,
                    "title": job_info.get("job_name", "Staff Request"),
                    "role": job_info.get("job_name", "Associate"),
                    "store_name": store_info.get("store_name", "Your Store"),
                    "date": str(created_request.get("shift_date", "")),
                    "start_time": str(created_request.get("start_time", "")),
                    "hourly_rate": job_info.get("base_compensation", 150),
                }
            }
        )
    except Exception as ev_err:
        logger.warning(f"Failed to publish SM_JOB_REQUEST_SUBMITTED: {ev_err}")

    return created_request

@router.get("/available", response_model=AvailableJobsResponse)
async def get_available_jobs(limit: int = 20, offset: int = 0, user_id: str = Depends(get_current_user)):
    try:
        # Fetch open requests and join jobs and stores
        try:
            response = supabase.table("manpower_requests").select(
                "request_id, job_id, store_id, workers_needed, shift_date, start_time, hours_duration, request_status, approval_status, "
                "jobs(job_id, job_name, base_compensation, category_id), "
                "stores(store_id, store_name, address, city, google_map_link)"
            ).eq("request_status", "open").order("shift_date", desc=False).order("start_time", desc=False).execute()
        except Exception:
            response = supabase.table("manpower_requests").select(
                "request_id, job_id, store_id, workers_needed, shift_date, start_time, hours_duration, request_status, approval_status, "
                "jobs(job_id, job_name, base_compensation, category), "
                "stores(store_id, store_name, address, city, google_map_link)"
            ).eq("request_status", "open").order("shift_date", desc=False).order("start_time", desc=False).execute()
        
        # Allow either 'approved' or 'confirmed'
        requests = [r for r in response.data if str(r.get("approval_status")).lower() in ("approved", "confirmed")]
        
        import datetime
        current_time = get_ist_now_naive()
        
        valid_requests = []
        for r in requests:
            shift_date_str = r.get("shift_date")
            start_time_str = r.get("start_time")
            
            if shift_date_str and start_time_str:
                try:
                    if len(start_time_str.split(':')) == 2:
                        start_time_str += ":00"
                    job_datetime_str = f"{shift_date_str} {start_time_str}"
                    job_datetime = datetime.datetime.strptime(job_datetime_str, "%Y-%m-%d %H:%M:%S")
                    
                    if job_datetime < current_time:
                        # Job is in the past, update its status to closed
                        supabase.table("manpower_requests").update({"request_status": "closed"}).eq("request_id", r["request_id"]).execute()
                        continue
                except Exception as e:
                    logger.error(f"Error parsing date/time for request {r['request_id']}: {e}")
            
            valid_requests.append(r)
            
        requests = valid_requests
        
        # Get user's currently accepted jobs to filter them out
        assignments = supabase.table("worker_job_assignments").select("request_id").eq("worker_id", user_id).execute()
        accepted_ids = {a["request_id"] for a in (assignments.data or [])}

        # Fetch worker's certified categories from user_category_certifications
        cert_resp = supabase.table("user_category_certifications").select("category_id").eq("user_id", user_id).execute()
        certified_cat_ids = {c["category_id"] for c in (cert_resp.data or []) if "category_id" in c}

        # If worker is not certified in any category, they cannot see any shifts
        if not certified_cat_ids:
            return AvailableJobsResponse(status="success", jobs=[])

        # Fetch worker's active selected job preferences
        prefs_resp = supabase.table("user_job_preferences").select("category_id").eq("user_id", user_id).execute()
        selected_cat_ids = {p["category_id"] for p in (prefs_resp.data or []) if "category_id" in p}

        # Eligible categories MUST be in the worker's active preferences AND certified AND active in the system
        try:
            active_doms_resp = supabase.table("job_domains").select("domain_id, is_active").execute()
            active_dom_ids = {d["domain_id"] for d in (active_doms_resp.data or []) if d.get("is_active") is not False}
            active_cats_resp = supabase.table("job_categories").select("category_id, domain_id, is_active").execute()
            active_cat_ids = {
                c["category_id"] for c in (active_cats_resp.data or [])
                if c.get("is_active") is not False and c.get("domain_id") in active_dom_ids
            }
            base_eligible = certified_cat_ids.intersection(selected_cat_ids) if selected_cat_ids else certified_cat_ids
            eligible_cat_ids = base_eligible.intersection(active_cat_ids)
        except Exception:
            eligible_cat_ids = certified_cat_ids.intersection(selected_cat_ids) if selected_cat_ids else certified_cat_ids

        if not eligible_cat_ids:
            return AvailableJobsResponse(status="success", jobs=[])

        # Fetch category names dictionary
        cats_resp = supabase.table("job_categories").select("category_id, name").execute()
        cats_name_map = {c["category_id"]: c["name"] for c in (cats_resp.data or [])}

        # Fetch all jobs to ensure accurate category mapping
        all_jobs_list = get_all_jobs()
        jobs_dict = {j["job_id"]: j for j in all_jobs_list}
        
        jobs = []
        for r in requests:
            if r["request_id"] in accepted_ids:
                continue
                
            job_info = r.get("jobs") or {}
            if isinstance(job_info, list) and len(job_info) > 0:
                job_info = job_info[0]
                
            store_info = r.get("stores") or {}
            if isinstance(store_info, list) and len(store_info) > 0:
                store_info = store_info[0]

            job_id = job_info.get("job_id") or r.get("job_id")
            resolved_job = jobs_dict.get(job_id) or job_info

            # Extract category ID from resolved job or nested query
            job_cat_id = resolved_job.get("category_id") or resolved_job.get("category")
            if not job_cat_id:
                job_cat_id = job_info.get("category_id") or job_info.get("category")

            # STRICT CATEGORY MATCH: Worker ONLY sees jobs in their active preference domain where they are certified!
            if not job_cat_id or job_cat_id not in eligible_cat_ids:
                continue

            category_name = cats_name_map.get(job_cat_id) or resolved_job.get("category_name") or ""
            job_name = resolved_job.get("job_name") or job_info.get("job_name", "")
            base_comp = resolved_job.get("base_compensation") if resolved_job.get("base_compensation") is not None else job_info.get("base_compensation", 0)

            jobs.append(JobResponse(
                request_id=r.get("request_id", ""),
                workers_needed=r.get("workers_needed", 1),
                shift_date=r.get("shift_date", ""),
                start_time=r.get("start_time", ""),
                hours_duration=float(r.get("hours_duration", 0)),
                request_status=r.get("request_status", ""),
                job_id=job_id or "",
                job_name=job_name,
                job_description=resolved_job.get("description") or job_info.get("description"),
                base_compensation=float(base_comp),
                category_id=job_cat_id,
                category_name=category_name,
                store_id=store_info.get("store_id", ""),
                store_name=store_info.get("store_name", ""),
                address=store_info.get("address"),
                city=store_info.get("city"),
                google_map_link=store_info.get("google_map_link")
            ))
            
        final_jobs = jobs[offset:offset+limit]
        return AvailableJobsResponse(status="success", jobs=final_jobs)
    except Exception as e:
        logger.error(f"Error fetching available jobs: {str(e)}")
        raise HTTPException(status_code=500, detail=str(e))

import datetime

@router.post("/accept/{request_id}", response_model=AcceptJobResponse)
async def accept_job(request_id: str, user_id: str = Depends(get_current_user)):
    try:
        # 1. Determine if we need to bypass checkpoints
        req_details = supabase.table("manpower_requests").select("shift_date, start_time").eq("request_id", request_id).execute()
        
        t90_status = "pending"
        t45_status = "pending"
        
        if req_details.data:
            rd = req_details.data[0]
            shift_date_str = rd.get("shift_date")
            start_time_str = rd.get("start_time")
            if shift_date_str and start_time_str:
                if len(start_time_str.split(':')) == 2:
                    start_time_str += ":00"
                try:
                    shift_dt = datetime.datetime.strptime(f"{shift_date_str} {start_time_str}", "%Y-%m-%d %H:%M:%S")
                    time_diff = shift_dt - get_ist_now_naive()
                    minutes_until_shift = time_diff.total_seconds() / 60.0
                    
                    if minutes_until_shift <= 90:
                        t90_status = "confirmed"
                    
                    if minutes_until_shift <= 45:
                        t45_status = "confirmed"
                except Exception as e:
                    logger.error(f"Error parsing date for accept_job bypass: {e}")
        else:
            raise HTTPException(status_code=404, detail="Job not found")

        # 2. Call the atomic RPC to lock, check and insert
        rpc_response = supabase.rpc(
            "accept_job_atomic", 
            {
                "p_request_id": request_id,
                "p_worker_id": user_id,
                "p_t90_status": t90_status,
                "p_t60_status": t45_status
            }
        ).execute()

        result = rpc_response.data
        if not result.get("success"):
            status_code = result.get("status_code", 400)
            raise HTTPException(status_code=status_code, detail=result.get("message", "Failed to accept job"))

        # Trigger Events:
        # Worker Flow 3: JOB_ACCEPTED
        # Store Manager Flow 3: SM_WORKER_ACCEPTED_JOB
        try:
            job_details = supabase.table("manpower_requests").select(
                "request_id, shift_date, start_time, hours_duration, store_id, jobs(job_name, base_compensation), stores(store_name, store_id)"
            ).eq("request_id", request_id).execute()
            
            worker_res = supabase.table("users").select("first_name, last_name, mobile_number, ratings").eq("user_id", user_id).execute()
            w_data = worker_res.data[0] if worker_res.data else {}
            w_name = f"{w_data.get('first_name', '')} {w_data.get('last_name', '')}".strip() or "Worker"
            w_phone = w_data.get("mobile_number") or ""
            w_rating = float(w_data.get("ratings") or 5.0)

            j_data = job_details.data[0] if job_details.data else {}
            j_title = (j_data.get("jobs") or {}).get("job_name", "Gig Shift")
            s_name = (j_data.get("stores") or {}).get("store_name", "Store")
            s_id = j_data.get("store_id")

            # 1. Publish JOB_ACCEPTED to worker
            EventBus.publish_event(
                event_name="JOB_ACCEPTED",
                user_id=user_id,
                payload={
                    "job": {
                        "id": request_id,
                        "title": j_title,
                        "store_name": s_name,
                        "date": str(j_data.get("shift_date", "")),
                        "start_time": str(j_data.get("start_time", ""))
                    }
                }
            )

            # 2. Find store manager for this store and publish SM_WORKER_ACCEPTED_JOB
            if s_id:
                mgr_res = supabase.table("user_store_assignment").select("user_id").eq("store_id", s_id).execute()
                for mgr in (mgr_res.data or []):
                    sm_uid = str(mgr.get("user_id"))
                    EventBus.publish_event(
                        event_name="SM_WORKER_ACCEPTED_JOB",
                        user_id=sm_uid,
                        payload={
                            "job": {
                                "id": request_id,
                                "title": j_title,
                                "store_name": s_name,
                                "date": str(j_data.get("shift_date", "")),
                                "start_time": str(j_data.get("start_time", ""))
                            },
                            "worker": {
                                "name": w_name,
                                "phone": w_phone,
                                "rating": w_rating
                            }
                        }
                    )
        except Exception as ev_err:
            logger.warning(f"Failed to publish JOB_ACCEPTED / SM_WORKER_ACCEPTED_JOB: {ev_err}")

        return AcceptJobResponse(status="success", message="Job accepted successfully")
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error accepting job: {str(e)}")
        raise HTTPException(status_code=500, detail=str(e))

@router.delete("/cancel/{request_id}")
async def cancel_job(request_id: str, user_id: str = Depends(get_current_user)):
    try:
        # 1. Check if the job is accepted by this user
        existing = supabase.table("worker_job_assignments").select("job_assignment_id").eq("request_id", request_id).eq("worker_id", user_id).execute()
        if not existing.data:
            raise HTTPException(status_code=400, detail="You have not accepted this job")
            
        # 1.5 Check time restriction (cannot cancel < 100 minutes before start)
        req_res = supabase.table("manpower_requests").select("shift_date, start_time").eq("request_id", request_id).execute()
        if req_res.data:
            from datetime import datetime
            shift_date = req_res.data[0].get("shift_date")
            start_time = req_res.data[0].get("start_time")
            if shift_date and start_time:
                shift_datetime = datetime.strptime(f"{shift_date} {start_time}", "%Y-%m-%d %H:%M:%S")
                diff = shift_datetime - get_ist_now_naive()
                if diff.total_seconds() > 0 and diff.total_seconds() < 5400:
                    raise HTTPException(status_code=400, detail="Cannot cancel job less than 90 minutes before start time")
                    
        # 2. Delete the assignment
        supabase.table("worker_job_assignments").delete().eq("request_id", request_id).eq("worker_id", user_id).execute()
        
        # 3. Update the manpower request status back to 'open'
        supabase.table("manpower_requests").update({"request_status": "open"}).eq("request_id", request_id).execute()
        
        return {"status": "success", "message": "Job successfully cancelled"}
    except Exception as e:
        logger.error(f"Error cancelling job: {str(e)}")
        raise HTTPException(status_code=500, detail=str(e))

@router.get("/accepted", response_model=MyAcceptedJobsResponse)
async def get_accepted_jobs(limit: int = 20, offset: int = 0, time_filter: str = None, user_id: str = Depends(get_current_user)):
    try:
        response = supabase.table("worker_job_assignments").select(
            "job_assignment_id, assignment_status, t90_status, t60_status, arrival_status, rating_score, rating_tags, rating_feedback, extension_status, extension_hours, manpower_requests(request_id, shift_date, start_time, hours_duration, jobs(job_id, job_name, base_compensation), stores(store_id, store_name, address, city, google_map_link, contact_number))"
        ).eq("worker_id", user_id).execute()
        
        jobs = []
        for r in response.data:
            req_info = r.get("manpower_requests")
            if not req_info:
                continue
            if isinstance(req_info, list) and len(req_info) > 0:
                req_info = req_info[0]
                
            job_info = req_info.get("jobs") or {}
            if isinstance(job_info, list) and len(job_info) > 0:
                job_info = job_info[0]
                
            store_info = req_info.get("stores") or {}
            if isinstance(store_info, list) and len(store_info) > 0:
                store_info = store_info[0]
                
            jobs.append(AcceptedJobResponse(
                job_assignment_id=r.get("job_assignment_id", ""),
                assignment_status=r.get("assignment_status", ""),
                request_id=req_info.get("request_id", ""),
                shift_date=req_info.get("shift_date", ""),
                start_time=req_info.get("start_time", ""),
                hours_duration=float(req_info.get("hours_duration", 0)),
                job_id=job_info.get("job_id", ""),
                job_name=job_info.get("job_name", ""),
                job_description=job_info.get("description"),
                base_compensation=float(job_info.get("base_compensation", 0)),
                store_id=store_info.get("store_id", ""),
                store_name=store_info.get("store_name", ""),
                address=store_info.get("address"),
                city=store_info.get("city"),
                google_map_link=store_info.get("google_map_link"),
                contact_number=store_info.get("contact_number"),
                t90_status=r.get("t90_status", "pending"),
                t45_status=r.get("t60_status", "pending"),
                arrival_status=r.get("arrival_status", "pending"),
                rating_score=r.get("rating_score"),
                rating_tags=r.get("rating_tags"),
                rating_feedback=r.get("rating_feedback"),
                extension_status=r.get("extension_status"),
                extension_hours=r.get("extension_hours") or 0
            ))
            
        import datetime
        current_date_str = get_ist_now_naive().strftime("%Y-%m-%d")
        
        filtered_jobs = []
        for j in jobs:
            s_date = str(j.shift_date)
            if time_filter == "today" and s_date != current_date_str:
                continue
            if time_filter == "upcoming" and s_date <= current_date_str:
                continue
            if time_filter == "past" and s_date >= current_date_str:
                continue
            filtered_jobs.append(j)
            
        filtered_jobs.sort(key=lambda x: (str(x.shift_date), str(x.start_time)), reverse=(time_filter == "past"))
        final_jobs = filtered_jobs[offset:offset+limit]
        return MyAcceptedJobsResponse(status="success", jobs=final_jobs)
    except Exception as e:
        logger.error(f"Error fetching accepted jobs: {str(e)}")
        raise HTTPException(status_code=500, detail=str(e))

from pydantic import BaseModel
class ConfirmJobRequest(BaseModel):
    step: str # 't90', 't45', or 'arrival'

@router.post("/confirm/{request_id}")
async def confirm_job_step(request_id: str, payload: ConfirmJobRequest, user_id: str = Depends(get_current_user)):
    try:
        step = payload.step
        if step not in ['t90', 't45', 'arrival']:
            raise HTTPException(status_code=400, detail="Invalid step")
            
        # Check if the job is accepted by this user
        existing = supabase.table("worker_job_assignments").select("job_assignment_id").eq("request_id", request_id).eq("worker_id", user_id).execute()
        if not existing.data:
            raise HTTPException(status_code=400, detail="You have not accepted this job")
            
        from datetime import datetime, timezone
        now_iso = datetime.now(timezone.utc).isoformat()
        update_data = {}
        if step == 't90':
            update_data = {"t90_status": "confirmed", "t90_accepted_at": now_iso}
        elif step == 't45':
            update_data = {"t60_status": "confirmed", "t60_accepted_at": now_iso}
        elif step == 'arrival':
            update_data = {"arrival_status": "arrived", "arrival_accepted_at": now_iso}
            
        supabase.table("worker_job_assignments").update(update_data).eq("request_id", request_id).eq("worker_id", user_id).execute()
        
        return {"status": "success", "message": f"Job step {step} confirmed"}
    except Exception as e:
        logger.error(f"Error confirming job step: {str(e)}")
        raise HTTPException(status_code=500, detail=str(e))
@router.get("/manager/requests")
async def get_manager_requests(limit: int = 20, offset: int = 0, time_filter: str = None, user_id: str = Depends(get_current_user)):
    try:
        # Verify store manager authorization
        user_resp = supabase.table("users").select("role_id").eq("user_id", user_id).execute()
        if not user_resp.data or not user_resp.data[0].get("role_id"):
            raise HTTPException(status_code=403, detail="Unauthorized: No role assigned")
        role_resp = supabase.table("roles").select("role_name").eq("role_id", user_resp.data[0]["role_id"]).execute()
        role_name = role_resp.data[0].get("role_name", "").lower() if role_resp.data else ""
        if "manager" not in role_name and "supervisor" not in role_name:
            raise HTTPException(status_code=403, detail="Unauthorized: Only store managers and supervisors can access this endpoint")

        # First find the store_assignment for this manager
        assignment = supabase.table("user_store_assignment").select("store_id, stores(store_name)").eq("user_id", user_id).execute()
        if not assignment.data:
            return {"status": "success", "requests": [], "store_name": None}
            
        store_id = assignment.data[0]["store_id"]
        store_name = None
        store_info = assignment.data[0].get("stores")
        if store_info:
            if isinstance(store_info, list) and len(store_info) > 0:
                store_name = store_info[0].get("store_name")
            elif isinstance(store_info, dict):
                store_name = store_info.get("store_name")
        
        # The frontend uses a single offset to paginate all 6 categories (Pending, Approved, Declined, Today, Upcoming, Past)
        # To ensure no bucket is empty, we fetch up to limit for each category independently using the same offset.
        
        base_select = (
            "request_id, workers_needed, shift_date, start_time, hours_duration, request_status, approval_status, decline_reason, "
            "jobs(job_id, job_name, base_compensation, description), "
            "stores(store_id, store_name, address, city), "
            "worker_job_assignments(job_assignment_id, worker_id, assignment_status, t90_status, t60_status, arrival_status, rating_score, rating_tags, rating_feedback, extension_status, extension_hours, users!fk_wja_worker(first_name, last_name, mobile_number))"
        )
        
        import datetime
        current_date_str = get_ist_now_naive().strftime("%Y-%m-%d")
        
        # Execute 6 independent paginated queries
        queries = [
            supabase.table("manpower_requests").select(base_select).eq("store_id", store_id).eq("approval_status", "pending").order("shift_date", desc=False).range(offset, offset+limit-1).execute(),
            supabase.table("manpower_requests").select(base_select).eq("store_id", store_id).in_("approval_status", ["approved", "confirmed"]).order("shift_date", desc=False).range(offset, offset+limit-1).execute(),
            supabase.table("manpower_requests").select(base_select).eq("store_id", store_id).in_("approval_status", ["declined", "rejected"]).order("shift_date", desc=False).range(offset, offset+limit-1).execute(),
            supabase.table("manpower_requests").select(base_select).eq("store_id", store_id).eq("shift_date", current_date_str).order("start_time", desc=False).range(offset, offset+limit-1).execute(),
            supabase.table("manpower_requests").select(base_select).eq("store_id", store_id).gt("shift_date", current_date_str).order("shift_date", desc=False).range(offset, offset+limit-1).execute(),
            supabase.table("manpower_requests").select(base_select).eq("store_id", store_id).lt("shift_date", current_date_str).order("shift_date", desc=True).range(offset, offset+limit-1).execute()
        ]
        
        all_data = []
        has_more = False
        seen_ids = set()
        
        for q in queries:
            if q.data:
                if len(q.data) == limit:
                    has_more = True
                for row in q.data:
                    rid = row.get("request_id")
                    if rid not in seen_ids:
                        seen_ids.add(rid)
                        all_data.append(row)
        
        requests = []
        for r in all_data:
            job_info = r.get("jobs") or {}
            if isinstance(job_info, list) and len(job_info) > 0:
                job_info = job_info[0]
            
            store_info = r.get("stores") or {}
            if isinstance(store_info, list) and len(store_info) > 0:
                store_info = store_info[0]
                
            raw_workers = r.get("worker_job_assignments") or []
            accepted_workers = []
            for w in raw_workers:
                user_info = w.get("users") or {}
                # The profile_pic_url might not exist, default to None
                # avatar_url = user_info.get("profile_pic_url")
                name = f"{user_info.get('first_name', '')} {user_info.get('last_name', '')}".strip() or "Unknown Worker"
                accepted_workers.append({
                    "id": w.get("worker_id"),
                    "assignment_id": w.get("job_assignment_id"),
                    "name": name,
                    "mobile_number": user_info.get("mobile_number"),
                    "status": w.get("assignment_status"),
                    "t90_status": w.get("t90_status", "pending") or "pending",
                    "t45_status": w.get("t60_status", "pending") or "pending",
                    "arrival_status": w.get("arrival_status", "pending") or "pending",
                    "role": job_info.get("job_name", ""),
                    "rating": {
                        "score": w.get("rating_score") or 0,
                        "tags": w.get("rating_tags") or [],
                        "feedback": w.get("rating_feedback") or ""
                    } if w.get("rating_score") else None,
                    "extension_status": w.get("extension_status"),
                    "extension_hours": w.get("extension_hours") or 0
                })
                
            requests.append({
                "request_id": r.get("request_id", ""),
                "workers_needed": r.get("workers_needed", 1),
                "workers_filled": len([w for w in accepted_workers if w["status"] in ["accepted", "completed"]]),
                "shift_date": r.get("shift_date", ""),
                "start_time": r.get("start_time", ""),
                "hours_duration": float(r.get("hours_duration") or 0),
                "request_status": r.get("request_status", ""),
                "approval_status": r.get("approval_status", ""),
                "decline_reason": r.get("decline_reason"),
                "job_id": job_info.get("job_id", ""),
                "job_name": job_info.get("job_name", ""),
                "job_description": job_info.get("description"),
                "base_compensation": float(job_info.get("base_compensation", 0)),
                "store_id": store_info.get("store_id", ""),
                "store_name": store_info.get("store_name", ""),
                "address": store_info.get("address"),
                "city": store_info.get("city"),
                "google_map_link": store_info.get("google_map_link"),
                "accepted_workers": accepted_workers
            })
            
        all_res = supabase.table("manpower_requests").select("request_id, shift_date, approval_status").eq("store_id", store_id).execute()
        
        counts = {
            "today": 0,
            "upcoming": 0,
            "past": 0,
            "pending": 0,
            "approved": 0,
            "declined": 0
        }
        
        for req in all_res.data:
            st = req.get("approval_status")
            if st == "pending": counts["pending"] += 1
            elif st in ["approved", "confirmed"]: counts["approved"] += 1
            elif st in ["declined", "rejected"]: counts["declined"] += 1
            
            d = req.get("shift_date")
            if st in ["approved", "confirmed"]:
                if d == current_date_str: counts["today"] += 1
                elif d and d > current_date_str: counts["upcoming"] += 1
                elif d and d < current_date_str: counts["past"] += 1

        return {"status": "success", "requests": requests, "store_name": store_name, "counts": counts, "has_more": has_more}
    except Exception as e:
        logger.error(f"Error fetching manager requests: {str(e)}")
        raise HTTPException(status_code=500, detail=str(e))

class CancelReasonRequest(BaseModel):
    cancellation_reason: str = ""

@router.post("/manager/jobs/assignment/{assignment_id}/cancel_and_replace")
async def manager_cancel_and_replace(
    assignment_id: str,
    payload: CancelReasonRequest,
    user_id: str = Depends(get_current_user)
):
    try:
        # First verify user is manager of this store
        # For brevity assuming get_current_user handles general auth, but we should strictly check store manager auth
        assignment_resp = supabase.table("worker_job_assignments").select("request_id, store_id").eq("job_assignment_id", assignment_id).execute()
        if not assignment_resp.data:
            raise HTTPException(status_code=404, detail="Assignment not found")
            
        request_id = assignment_resp.data[0]["request_id"]
        job_store_id = assignment_resp.data[0]["store_id"]
        
        # Verify store manager authorization
        user_resp = supabase.table("users").select("role_id").eq("user_id", user_id).execute()
        if not user_resp.data or not user_resp.data[0].get("role_id"):
            raise HTTPException(status_code=403, detail="Unauthorized: No role assigned")
            
        role_resp = supabase.table("roles").select("role_name").eq("role_id", user_resp.data[0]["role_id"]).execute()
        role_name = role_resp.data[0].get("role_name", "").lower() if role_resp.data else ""
        
        if "manager" not in role_name and "supervisor" not in role_name:
            raise HTTPException(status_code=403, detail="Unauthorized: Only store managers and supervisors can access this endpoint")
            
        store_assignment = supabase.table("user_store_assignment").select("store_id").eq("user_id", user_id).execute()
        if not store_assignment.data or str(store_assignment.data[0]["store_id"]) != str(job_store_id):
            raise HTTPException(status_code=403, detail="You are not authorized to manage jobs for this store")

        
        # 1. Cancel the assignment
        supabase.table("worker_job_assignments").update({
            "assignment_status": "cancelled",
            "cancellation_reason": payload.cancellation_reason,
            "t90_status": "cancelled",
            "t60_status": "cancelled",
            "arrival_status": "cancelled"
        }).eq("job_assignment_id", assignment_id).execute()
        
        # 2. Re-open the manpower request to find replacement
        supabase.table("manpower_requests").update({"request_status": "open"}).eq("request_id", request_id).execute()
        
        return {"status": "success", "message": "Worker cancelled and shift re-opened for urgent replacement."}
    except Exception as e:
        logger.error(f"Error in cancel_and_replace: {str(e)}")
        raise HTTPException(status_code=500, detail=str(e))

import random
import string
import logging
logger = logging.getLogger(__name__)

class VerifyOtpRequest(BaseModel):
    otp_code: str
    worker_id: str

@router.post("/accept/{request_id}/start-otp")
async def generate_start_otp(request_id: str, user_id: str = Depends(get_current_user)):
    try:
        # Check if the job is accepted by this user
        existing = supabase.table("worker_job_assignments").select("job_assignment_id, arrival_status, assignment_status").eq("request_id", request_id).eq("worker_id", user_id).execute()
        if not existing.data:
            raise HTTPException(status_code=400, detail="You have not accepted this job")
            
        assignment = existing.data[0]
        if assignment.get("assignment_status") != "accepted":
            raise HTTPException(status_code=400, detail="Job is not in a valid state to generate OTP")
            
        # Check if shift time has started
        req_res = supabase.table("manpower_requests").select("shift_date, start_time").eq("request_id", request_id).execute()
        if req_res.data:
            rd = req_res.data[0]
            shift_date = rd.get("shift_date")
            start_time = rd.get("start_time")
            if shift_date and start_time:
                from datetime import datetime, timedelta
                if len(start_time.split(':')) == 2:
                    start_time += ":00"
                try:
                    from datetime import timezone
                    shift_datetime = datetime.strptime(f"{shift_date} {start_time}", "%Y-%m-%d %H:%M:%S")
                    if get_ist_now_naive() < shift_datetime - timedelta(minutes=10):
                        raise HTTPException(status_code=400, detail="Cannot generate OTP more than 10 minutes before shift")
                    if get_ist_now_naive() > shift_datetime:
                        supabase.table("worker_job_assignments").update({
                            "assignment_status": "no_show",
                            "rating_score": 1,
                            "rating_feedback": "Auto-assigned due to No Show",
                            "rated_at": get_ist_now().isoformat()
                        }).eq("job_assignment_id", assignment.get("job_assignment_id")).execute()
                        
                        # Recalculate average rating
                        worker_id = user_id
                        ratings_resp = supabase.table("worker_job_assignments").select("rating_score").eq("worker_id", worker_id).not_.is_("rating_score", "null").execute()
                        if ratings_resp.data:
                            total_score = sum([r.get("rating_score", 0) for r in ratings_resp.data])
                            num_rated_shifts = len(ratings_resp.data)
                            avg_score = round(total_score / num_rated_shifts)
                            supabase.table("users").update({
                                "ratings": avg_score,
                                "shifts_completed": num_rated_shifts
                            }).eq("user_id", worker_id).execute()
                            
                        raise HTTPException(status_code=400, detail="Shift start time has already passed. Marked as No Show.")
                except HTTPException:
                    raise
                except Exception as e:
                    logger.error(f"Error parsing date in start-otp: {e}")

        otp_code = ''.join(random.choices(string.digits, k=4))
        
        # Check if OTP already exists
        existing_otp = supabase.table("job_start_otps").select("id").eq("request_id", request_id).eq("worker_id", user_id).execute()
        
        if existing_otp.data:
            supabase.table("job_start_otps").update({"otp_code": otp_code, "is_verified": False}).eq("id", existing_otp.data[0]["id"]).execute()
        else:
            supabase.table("job_start_otps").insert({
                "request_id": request_id,
                "worker_id": user_id,
                "otp_code": otp_code,
                "is_verified": False
            }).execute()
            
        return {"status": "success", "otp_code": otp_code}
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error generating OTP: {str(e)}")
        raise HTTPException(status_code=500, detail=str(e))

@router.post("/manager/jobs/assignment/{assignment_id}/verify-otp")
async def verify_start_otp(assignment_id: str, payload: VerifyOtpRequest, user_id: str = Depends(get_current_user)):
    try:
        assignment_resp = supabase.table("worker_job_assignments").select("request_id, store_id").eq("job_assignment_id", assignment_id).execute()
        if not assignment_resp.data:
            raise HTTPException(status_code=404, detail="Assignment not found")
            
        request_id = assignment_resp.data[0]["request_id"]
        job_store_id = assignment_resp.data[0]["store_id"]
        
        # Verify store manager authorization
        user_resp = supabase.table("users").select("role_id").eq("user_id", user_id).execute()
        if not user_resp.data or not user_resp.data[0].get("role_id"):
            raise HTTPException(status_code=403, detail="Unauthorized: No role assigned")
            
        role_resp = supabase.table("roles").select("role_name").eq("role_id", user_resp.data[0]["role_id"]).execute()
        role_name = role_resp.data[0].get("role_name", "").lower() if role_resp.data else ""
        
        if "manager" not in role_name and "supervisor" not in role_name:
            raise HTTPException(status_code=403, detail="Unauthorized: Only store managers and supervisors can access this endpoint")
            
        store_assignment = supabase.table("user_store_assignment").select("store_id").eq("user_id", user_id).execute()
        if not store_assignment.data or str(store_assignment.data[0]["store_id"]) != str(job_store_id):
            raise HTTPException(status_code=403, detail="You are not authorized to manage jobs for this store")
        
        # Validate time limit before verifying
        req_res = supabase.table("manpower_requests").select("shift_date, start_time").eq("request_id", request_id).execute()
        if req_res.data:
            rd = req_res.data[0]
            shift_date = rd.get("shift_date")
            start_time = rd.get("start_time")
            if shift_date and start_time:
                from datetime import datetime
                if len(start_time.split(':')) == 2:
                    start_time += ":00"
                try:
                    from datetime import timezone
                    shift_datetime = datetime.strptime(f"{shift_date} {start_time}", "%Y-%m-%d %H:%M:%S")
                    if get_ist_now_naive() > shift_datetime:
                        supabase.table("worker_job_assignments").update({
                            "assignment_status": "no_show",
                            "rating_score": 1,
                            "rating_feedback": "Auto-assigned due to No Show",
                            "rated_at": get_ist_now().isoformat()
                        }).eq("job_assignment_id", assignment_id).execute()
                        
                        # Recalculate average rating
                        worker_id = payload.worker_id
                        ratings_resp = supabase.table("worker_job_assignments").select("rating_score").eq("worker_id", worker_id).not_.is_("rating_score", "null").execute()
                        if ratings_resp.data:
                            total_score = sum([r.get("rating_score", 0) for r in ratings_resp.data])
                            num_rated_shifts = len(ratings_resp.data)
                            avg_score = round(total_score / num_rated_shifts)
                            supabase.table("users").update({
                                "ratings": avg_score,
                                "shifts_completed": num_rated_shifts
                            }).eq("user_id", worker_id).execute()
                            
                        raise HTTPException(status_code=400, detail="Job start time has passed. Worker marked as No Show.")
                except HTTPException:
                    raise
                except Exception as e:
                    logger.error(f"Error parsing date in verify-otp: {e}")

        otp_resp = supabase.table("job_start_otps").select("id, otp_code, is_verified").eq("request_id", request_id).eq("worker_id", payload.worker_id).execute()
        
        if not otp_resp.data:
            raise HTTPException(status_code=400, detail="No OTP requested for this job")
            
        if otp_resp.data[0]["is_verified"]:
            raise HTTPException(status_code=400, detail="OTP already verified")
            
        if otp_resp.data[0]["otp_code"] != payload.otp_code:
            raise HTTPException(status_code=400, detail="Invalid OTP code")
            
        supabase.table("job_start_otps").delete().eq("id", otp_resp.data[0]["id"]).execute()
        
        supabase.table("worker_job_assignments").update({
            "assignment_status": "started"
        }).eq("job_assignment_id", assignment_id).execute()
        
        # Clean up Redis tracking state and broadcast stop event to store manager
        try:
            import json
            from tracking.redis_client import clear_tracking_keys, get_redis
            await clear_tracking_keys(worker_id=payload.worker_id, job_id=request_id)
            client = await get_redis()
            await client.publish(f"job:{request_id}:location_updates", json.dumps({
                "type": "tracking_stopped",
                "worker_id": payload.worker_id,
                "job_id": request_id,
                "reason": "otp_verified"
            }))
        except Exception as redis_err:
            logger.warning(f"[VerifyOtp] Error clearing tracking in Redis: {redis_err}")
        
        # Trigger Store Manager Flow 4: SM_JOB_STARTED
        try:
            worker_res = supabase.table("users").select("first_name, last_name, mobile_number").eq("user_id", payload.worker_id).execute()
            w_data = worker_res.data[0] if worker_res.data else {}
            w_name = f"{w_data.get('first_name', '')} {w_data.get('last_name', '')}".strip() or "Worker"

            req_res = supabase.table("manpower_requests").select("shift_date, start_time, jobs(job_name), stores(store_name)").eq("request_id", request_id).execute()
            r_data = req_res.data[0] if req_res.data else {}
            j_title = (r_data.get("jobs") or {}).get("job_name", "Gig Shift")
            s_name = (r_data.get("stores") or {}).get("store_name", "Store")

            EventBus.publish_event(
                event_name="SM_JOB_STARTED",
                user_id=user_id,
                payload={
                    "job": {
                        "id": request_id,
                        "title": j_title,
                        "store_name": s_name,
                        "start_time": str(r_data.get("start_time", ""))
                    },
                    "worker": {
                        "name": w_name,
                        "phone": w_data.get("mobile_number", "")
                    }
                }
            )
        except Exception as ev_err:
            logger.warning(f"Failed to publish SM_JOB_STARTED: {ev_err}")

        return {"status": "success", "message": "Job started successfully"}
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error verifying OTP: {str(e)}")
        raise HTTPException(status_code=500, detail=str(e))

@router.post("/manager/jobs/assignment/{assignment_id}/complete")
async def manager_complete_job(
    assignment_id: str,
    payload: CompleteJobRequest,
    user_id: str = Depends(get_current_user)
):
    try:
        from datetime import datetime, timezone
        
        # Verify assignment exists
        assignment_resp = supabase.table("worker_job_assignments").select("request_id, store_id, assignment_status, worker_id").eq("job_assignment_id", assignment_id).execute()
        if not assignment_resp.data:
            raise HTTPException(status_code=404, detail="Assignment not found")
            
        job_store_id = assignment_resp.data[0]["store_id"]
        
        # Verify store manager authorization
        user_resp = supabase.table("users").select("role_id").eq("user_id", user_id).execute()
        if not user_resp.data or not user_resp.data[0].get("role_id"):
            raise HTTPException(status_code=403, detail="Unauthorized: No role assigned")
            
        role_resp = supabase.table("roles").select("role_name").eq("role_id", user_resp.data[0]["role_id"]).execute()
        role_name = role_resp.data[0].get("role_name", "").lower() if role_resp.data else ""
        
        if "manager" not in role_name and "supervisor" not in role_name:
            raise HTTPException(status_code=403, detail="Unauthorized: Only store managers and supervisors can access this endpoint")
            
        store_assignment = supabase.table("user_store_assignment").select("store_id").eq("user_id", user_id).execute()
        if not store_assignment.data or str(store_assignment.data[0]["store_id"]) != str(job_store_id):
            raise HTTPException(status_code=403, detail="You are not authorized to manage jobs for this store")
                    
        if assignment_resp.data[0].get("assignment_status") != "started":
            raise HTTPException(status_code=400, detail="Only started shifts can be completed and rated")
            
        now_iso = get_ist_now().isoformat()
        
        # Update assignment to completed and save rating
        supabase.table("worker_job_assignments").update({
            "assignment_status": "completed",
            "rating_score": payload.rating_score,
            "rating_tags": payload.rating_tags,
            "rating_feedback": payload.rating_feedback,
            "rated_by": user_id,
            "rated_at": now_iso
        }).eq("job_assignment_id", assignment_id).execute()
        
        worker_id = assignment_resp.data[0].get("worker_id")
        request_id = assignment_resp.data[0].get("request_id")
        
        # Recalculate average rating and shifts completed
        if worker_id:
            ratings_resp = supabase.table("worker_job_assignments").select("rating_score").eq("worker_id", worker_id).not_.is_("rating_score", "null").execute()
            if ratings_resp.data:
                total_score = sum([r.get("rating_score", 0) for r in ratings_resp.data])
                num_rated_shifts = len(ratings_resp.data)
                avg_score = round(total_score / num_rated_shifts)
                supabase.table("users").update({
                    "ratings": avg_score,
                    "shifts_completed": num_rated_shifts
                }).eq("user_id", worker_id).execute()
                
            # Create payment record
            req_resp = supabase.table("manpower_requests").select("hours_duration, job_id").eq("request_id", request_id).execute()
            if req_resp.data:
                hours = req_resp.data[0].get("hours_duration", 0)
                job_id = req_resp.data[0].get("job_id")
                
                job_resp = supabase.table("jobs").select("base_compensation").eq("job_id", job_id).execute()
                base_comp_paise = job_resp.data[0].get("base_compensation", 0) if job_resp.data else 0
                
                from decimal import Decimal, ROUND_HALF_UP
                hours_dec = Decimal(str(hours))
                base_comp_dec = Decimal(str(base_comp_paise))
                
                amount = float((hours_dec * base_comp_dec).quantize(Decimal('0.01'), rounding=ROUND_HALF_UP))
                
                # Calculate extension premium if accepted
                ext_hours = assignment_resp.data[0].get("extension_hours", 0)
                ext_status = assignment_resp.data[0].get("extension_status")
                if ext_status == "accepted" and ext_hours:
                    ext_hours_dec = Decimal(str(ext_hours))
                    ext_amount = float((ext_hours_dec * base_comp_dec * Decimal('1.10')).quantize(Decimal('0.01'), rounding=ROUND_HALF_UP))
                    amount += ext_amount
                
                user_res = supabase.table("users").select("upi_id").eq("user_id", worker_id).execute()
                upi_id = user_res.data[0].get("upi_id") if user_res.data else None
                
                create_payment_record(
                    job_assignment_id=assignment_id,
                    worker_id=worker_id,
                    amount=amount,
                    upi_id=upi_id
                )

        # Trigger Events:
        # 1. Worker Flow 4: JOB_COMPLETED
        # 2. Worker Flow 6: FEEDBACK_SUBMITTED
        # 3. Store Manager Flow 6: SM_JOB_COMPLETED
        try:
            req_info = supabase.table("manpower_requests").select("shift_date, jobs(job_name), stores(store_name)").eq("request_id", request_id).execute()
            r_data = req_info.data[0] if req_info.data else {}
            j_title = (r_data.get("jobs") or {}).get("job_name", "Gig Shift")
            s_name = (r_data.get("stores") or {}).get("store_name", "Store")

            worker_res = supabase.table("users").select("first_name, last_name").eq("user_id", worker_id).execute()
            w_data = worker_res.data[0] if worker_res.data else {}
            w_name = f"{w_data.get('first_name', '')} {w_data.get('last_name', '')}".strip() or "Worker"

            mgr_res = supabase.table("users").select("first_name, last_name").eq("user_id", user_id).execute()
            m_data = mgr_res.data[0] if mgr_res.data else {}
            m_name = f"{m_data.get('first_name', '')} {m_data.get('last_name', '')}".strip() or "Store Manager"

            # 1. Worker receives shift completed notification
            EventBus.publish_event(
                event_name="JOB_COMPLETED",
                user_id=worker_id,
                payload={
                    "job": {
                        "id": request_id,
                        "title": j_title,
                        "store_name": s_name
                    }
                }
            )

            # 2. Worker receives feedback notification
            EventBus.publish_event(
                event_name="FEEDBACK_SUBMITTED",
                user_id=worker_id,
                payload={
                    "job": {
                        "id": request_id,
                        "title": j_title,
                        "store_name": s_name
                    },
                    "feedback": {
                        "rating": payload.rating_score,
                        "comments": payload.rating_feedback or "Great work!",
                        "store_name": s_name,
                        "manager_name": m_name
                    }
                }
            )

            # 3. Store Manager receives completion confirmation
            EventBus.publish_event(
                event_name="SM_JOB_COMPLETED",
                user_id=user_id,
                payload={
                    "job": {
                        "id": request_id,
                        "title": j_title,
                        "store_name": s_name
                    },
                    "worker": {
                        "name": w_name
                    }
                }
            )
        except Exception as ev_err:
            logger.warning(f"Failed to publish completion events: {ev_err}")
        
        return {"status": "success", "message": "Shift completed and rating saved successfully"}
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error completing job assignment: {str(e)}")
        raise HTTPException(status_code=500, detail=str(e))

@router.post("/manager/jobs/assignment/{assignment_id}/extend")
async def request_job_extension(assignment_id: str, payload: ExtendJobRequest, user_id: str = Depends(get_current_user)):
    try:
        user_resp = supabase.table("users").select("role_id").eq("user_id", user_id).execute()
        if not user_resp.data:
            raise HTTPException(status_code=404, detail="User not found")
            
        role_resp = supabase.table("roles").select("role_name").eq("role_id", user_resp.data[0]["role_id"]).execute()
        role_name = role_resp.data[0].get("role_name", "").lower() if role_resp.data else ""
        
        if "manager" not in role_name and "supervisor" not in role_name:
            raise HTTPException(status_code=403, detail="Unauthorized")

        supabase.table("worker_job_assignments").update({
            "extension_hours": payload.hours,
            "extension_status": "pending"
        }).eq("job_assignment_id", assignment_id).execute()

        return {"status": "success", "message": "Extension requested"}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@router.post("/worker/jobs/assignment/{assignment_id}/respond-extension")
async def respond_job_extension(assignment_id: str, payload: RespondExtensionRequest, user_id: str = Depends(get_current_user)):
    try:
        if payload.status not in ["accepted", "rejected"]:
            raise HTTPException(status_code=400, detail="Invalid status")

        supabase.table("worker_job_assignments").update({
            "extension_status": payload.status
        }).eq("job_assignment_id", assignment_id).eq("worker_id", user_id).execute()

        return {"status": "success", "message": f"Extension {payload.status}"}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))
