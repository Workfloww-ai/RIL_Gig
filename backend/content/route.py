from fastapi import APIRouter, HTTPException, Depends
from typing import List
from .schemas import ContentModuleResponse, QuizSubmissionRequest
from db.content_library_db import get_all_modules, get_modules_with_progress, process_quiz_submission
from utils.jwt_auth import get_current_user
from utils.notifications.event_bus import EventBus
from utils.supabase_client import supabase

router = APIRouter()

@router.get("/modules", response_model=List[ContentModuleResponse])
async def fetch_modules(limit: int = 100, offset: int = 0, user_id: str = Depends(get_current_user)):
    try:
        modules = get_modules_with_progress(user_id, limit=limit, offset=offset)
        return modules
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to fetch content modules: {str(e)}")

@router.post("/submit-quiz")
async def submit_quiz(request: QuizSubmissionRequest, user_id: str = Depends(get_current_user)):
    try:
        result = process_quiz_submission(user_id, request.module_id, request.score)
        
        # Trigger Worker Flow 5: CERTIFICATE_GENERATED if quiz passed
        if result.get("passed"):
            try:
                mod_res = supabase.table("content_library").select("title, category_name").eq("id", request.module_id).execute()
                m_info = mod_res.data[0] if mod_res.data else {}
                title = m_info.get("title", "Training Module")
                category = m_info.get("category_name", "Store Operations")

                EventBus.publish_event(
                    event_name="CERTIFICATE_GENERATED",
                    user_id=user_id,
                    payload={
                        "certificate": {
                            "title": f"{title} Certification",
                            "category": category,
                            "url": f"/library"
                        }
                    }
                )
            except Exception as ev_err:
                print(f"Failed to publish CERTIFICATE_GENERATED: {ev_err}")

        return result
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to submit quiz: {str(e)}")
