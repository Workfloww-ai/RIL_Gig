import json
import logging
from fastapi import APIRouter, HTTPException, UploadFile, File, Form, Path, Request
from typing import List
import random
import os

logger = logging.getLogger(__name__)

from .schemas import MobileCheckRequest, SignupRequest, DocumentMetadata, SendOTPRequest, VerifyOTPRequest, DeleteAccountRequest, RefreshTokenRequest, LoginPasswordRequest, ForgotPasswordRequest, ResetPasswordRequest, ChangePasswordRequest, AadhaarSendOTPRequest, AadhaarVerifyOTPRequest, PanVerifyRequest
import httpx
from utils.sms import send_otp_sms
from utils.supabase_client import supabase
from utils.jwt_auth import create_access_token, create_refresh_token, get_current_user, SECRET_KEY, ALGORITHM
import jwt
from fastapi import Depends
from db.auth_db import mark_user_verified
from utils.email import send_password_reset_email
import hmac
import hashlib
from utils.limiter import limiter
from datetime import datetime, timedelta, timezone
import uuid
import binascii

def get_secure_file_extension(file_bytes: bytes) -> str:
    """Returns the true file extension by verifying magic bytes, or raises ValueError."""
    if file_bytes.startswith(b'\xff\xd8\xff'):
        return 'jpg'
    elif file_bytes.startswith(b'\x89PNG\r\n\x1a\n'):
        return 'png'
    elif file_bytes.startswith(b'%PDF-'):
        return 'pdf'
    else:
        raise ValueError("Invalid file signature. File may be malicious or unsupported.")

def hash_otp(otp: str) -> str:
    """Creates an HMAC-SHA256 hash of the OTP to prevent trivial brute force."""
    key = SECRET_KEY.encode('utf-8') if SECRET_KEY else b'default_secret_key_123'
    return hmac.new(key, str(otp).encode('utf-8'), hashlib.sha256).hexdigest()

def hash_document_number(doc_number: str) -> str:
    """Creates a deterministic SHA-256 hash of document numbers (e.g., PAN) for secure storage and indexing."""
    if not doc_number:
        return ""
    clean = str(doc_number).strip().upper()
    return hashlib.sha256(clean.encode('utf-8')).hexdigest()

def hash_password(password: str) -> str:
    """Hash a password for storing."""
    salt = hashlib.sha256(os.urandom(60)).hexdigest().encode('ascii')
    pwdhash = hashlib.pbkdf2_hmac('sha512', password.encode('utf-8'), salt, 100000)
    pwdhash = binascii.hexlify(pwdhash)
    return (salt + pwdhash).decode('ascii')

def verify_password(stored_password: str, provided_password: str) -> bool:
    """Verify a stored password against one provided by user"""
    if len(stored_password) < 64: return False
    salt = stored_password[:64].encode('ascii')
    stored_hash = stored_password[64:]
    pwdhash = hashlib.pbkdf2_hmac('sha512', provided_password.encode('utf-8'), salt, 100000)
    pwdhash = binascii.hexlify(pwdhash).decode('ascii')
    return pwdhash == stored_hash

router = APIRouter()

def get_mobile_variations(mobile: str):
    """Returns the mobile number without '+' and with '+' for robust DB querying."""
    clean = mobile.replace("+", "").replace(" ", "").strip()
    return clean, f"+{clean}"

@router.post("/check-mobile")
async def check_mobile(payload: MobileCheckRequest):
    clean, with_plus = get_mobile_variations(payload.mobile_number)
    # Check for both variations in the database to prevent duplicates
    response = supabase.table("users").select("user_id, role_id").or_(f"mobile_number.eq.{clean},mobile_number.eq.{with_plus}").execute()
    
    if len(response.data) > 0:
        user_data = response.data[0]
        if user_data.get("role_id"):
            role_resp = supabase.table("roles").select("role_name").eq("role_id", user_data["role_id"]).execute()
            if role_resp.data and role_resp.data[0]["role_name"].lower() == "finance":
                return {"status": "redirect_finance", "message": "Finance users should login via the web portal."}
                
        # User exists, they should just login (we can trigger send OTP here or let them call /send-otp)
        return {"status": "existing_user", "message": "User found, proceed to login"}
    else:
        return {"status": "new_user", "message": "User not found, please proceed to signup"}

@router.get("/me")
async def get_my_profile(user_id: str = Depends(get_current_user)):
    from db.jobs_db import get_recent_activity
    response = supabase.table("users").select("first_name, last_name, email, mobile_number, role_id, ratings, shifts_completed, address, city, state, dob, created_at, tenant_id, tenants(tenant_name)").eq("user_id", user_id).execute()
    if not response.data:
        raise HTTPException(status_code=404, detail="User not found")
    
    user_data = response.data[0]
    tenant_info = user_data.pop("tenants", None)
    if tenant_info:
        if isinstance(tenant_info, list) and len(tenant_info) > 0:
            user_data["tenant_name"] = tenant_info[0].get("tenant_name")
        else:
            user_data["tenant_name"] = tenant_info.get("tenant_name")
            
    if user_data.get("role_id"):
        role_resp = supabase.table("roles").select("role_name").eq("role_id", user_data["role_id"]).execute()
        user_data["role_name"] = role_resp.data[0]["role_name"].lower() if role_resp.data else "worker"
    else:
        user_data["role_name"] = "worker"
        
    if user_data["role_name"] == "worker":
        user_data["recent_activity"] = get_recent_activity(user_id)
        
    # Fetch Profile Pic (Live Photo)
    try:
        doc_type_resp = supabase.table("document_type").select("doc_id").ilike("name", "Live Photo").execute()
        if doc_type_resp.data:
            doc_id = doc_type_resp.data[0]["doc_id"]
            user_doc = supabase.table("user_documents").select("doc_url").eq("user_id", user_id).eq("doc_id", doc_id).execute()
            if user_doc.data:
                user_data["profile_pic_url"] = user_doc.data[0]["doc_url"]
    except Exception as e:
        logger.error(f"Error fetching profile pic: {e}")
        
    return user_data

@router.post("/me/profile-pic")
async def update_profile_pic(file: UploadFile = File(...), user_id: str = Depends(get_current_user)):
    MAX_FILE_SIZE = 2 * 1024 * 1024  # 2 MB
    ALLOWED_MIME_TYPES = {"image/jpeg", "image/jpg", "image/png"}
    
    mime_type = file.content_type.lower() if file.content_type else ""
    ext = file.filename.lower().split('.')[-1] if file.filename else ""
    is_valid = mime_type in ALLOWED_MIME_TYPES or ext in ["jpg", "jpeg", "png"]
    
    if not is_valid:
        raise HTTPException(status_code=400, detail=f"Invalid file type for {file.filename} (MIME: {mime_type}). Allowed types: JPEG, JPG, PNG.")
    if file.size and file.size > MAX_FILE_SIZE:
        raise HTTPException(status_code=400, detail="File is too large. Maximum size is 2MB.")
        
    doc_type_resp = supabase.table("document_type").select("doc_id").ilike("name", "Live Photo").execute()
    if not doc_type_resp.data:
        raise HTTPException(status_code=400, detail="Live Photo document type not found in database.")
    doc_id = doc_type_resp.data[0]["doc_id"]
    
    file_bytes = await file.read()
    
    # 1. Verify Magic Bytes
    try:
        true_ext = get_secure_file_extension(file_bytes)
        if true_ext not in ["jpg", "png"]:
            raise HTTPException(status_code=400, detail="Invalid file signature for a profile picture. Allowed types: JPEG, JPG, PNG.")
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
        
    # 2. Generate secure random filename
    secure_filename = f"profile_pic_{uuid.uuid4().hex}.{true_ext}"
    file_path = f"users/{user_id}/{secure_filename}"
    
    try:
        supabase.storage.from_("documents").upload(
            file_path, 
            file_bytes, 
            file_options={"upsert": "true", "content-type": f"image/{'jpeg' if true_ext == 'jpg' else 'png'}"}
        )
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Storage upload failed: {str(e)}")
    
    doc_url = supabase.storage.from_("documents").get_public_url(file_path)
    
    # Update DB
    existing = supabase.table("user_documents").select("user_id").eq("user_id", user_id).eq("doc_id", doc_id).execute()
    if len(existing.data) > 0:
        supabase.table("user_documents").update({"doc_url": doc_url}).eq("user_id", user_id).eq("doc_id", doc_id).execute()
    else:
        supabase.table("user_documents").insert({
            "user_id": user_id,
            "doc_id": doc_id,
            "doc_number": "PROFILE_PIC",
            "doc_url": doc_url
        }).execute()
        
    return {"status": "success", "profile_pic_url": doc_url}

@router.get("/me/stats")
async def get_my_stats(month: str = None, user_id: str = Depends(get_current_user)):
    try:
        from datetime import datetime
        if not month:
            month = datetime.now().strftime("%Y-%m")
            
        # Get store name
        assignment_response = supabase.table("user_store_assignment").select(
            "store_id, stores(store_name)"
        ).eq("user_id", user_id).execute()
        
        store_name = "DMart" # Default fallback
        if assignment_response.data and len(assignment_response.data) > 0:
            store_data = assignment_response.data[0].get("stores")
            if store_data:
                store_name = store_data.get("store_name", "DMart")

        total_requests = 0
        hours_completed = 0
        
        if assignment_response.data and len(assignment_response.data) > 0:
            store_id = assignment_response.data[0]["store_id"]
            
            requests_resp = supabase.table("manpower_requests").select("request_id, shift_date").eq("store_id", store_id).execute()
            if requests_resp.data:
                for req in requests_resp.data:
                    if req.get("shift_date", "") and req.get("shift_date", "").startswith(month):
                        total_requests += 1
            
            # Calculate hours completed for the selected month
            
            assignments_resp = supabase.table("worker_job_assignments").select(
                "assignment_status, manpower_requests(hours_duration, shift_date)"
            ).eq("store_id", store_id).eq("assignment_status", "completed").execute()
            
            if assignments_resp.data:
                for row in assignments_resp.data:
                    req = row.get("manpower_requests")
                    if req:
                        req_data = req[0] if isinstance(req, list) and len(req) > 0 else (req if isinstance(req, dict) else {})
                        shift_date = req_data.get("shift_date", "")
                        if shift_date.startswith(month):
                            hours_completed += float(req_data.get("hours_duration", 0))

        return {
            "store_name": store_name,
            "total_requests": total_requests,
            "hours_completed": int(hours_completed),
            "rating": 5.0
        }
    except Exception as e:
        logger.error(f"Error fetching stats: {str(e)}")
        raise HTTPException(status_code=500, detail=str(e))

# 1. POST /auth/signup
@router.post("/signup")
async def signup(payload: SignupRequest):
    # Fetch the default role_id for 'worker'
    role_response = supabase.table("roles").select("role_id").ilike("role_name", "worker").execute()
    if not role_response.data:
        raise HTTPException(status_code=500, detail="Default worker role not found in the database.")
    role_id = role_response.data[0]["role_id"]
    
    clean_mobile, _ = get_mobile_variations(payload.mobile_number)
    
    user_dict = {
        "mobile_number": clean_mobile,
        "first_name": payload.first_name,
        "last_name": payload.last_name,
        "email": payload.email,
        "address": payload.address,
        "city": payload.city,
        "state": payload.state,
        "pincode": payload.pincode,
        "dob": payload.dob,
        "gender": payload.gender,
        "upi_id": payload.upi_id,
        "alternate_number": payload.alternate_number,
        "role_id": role_id
    }
    
    # Clean up None values
    user_dict = {k: v for k, v in user_dict.items() if v is not None}
    
    try:
        user_res = supabase.table("users").insert(user_dict).execute()
        user_id = user_res.data[0]["user_id"]
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"Failed to create user: {str(e)}")
        
    return {"status": "success", "user_id": user_id}


# 2. POST /users/{user_id}/documents
@router.post("/users/{user_id}/documents")
async def upload_documents(
    user_id: str = Path(...),
    metadata: str = Form(..., description="JSON array of DocumentMetadata"),
    files: List[UploadFile] = File(...)
):
    try:
        meta_list = json.loads(metadata)
        parsed_metadata = [DocumentMetadata(**m) for m in meta_list]
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"Invalid metadata JSON: {str(e)}")

    uploaded_docs = []
    
    MAX_FILE_SIZE = 10 * 1024 * 1024  # 10 MB
    ALLOWED_MIME_TYPES = {"image/jpeg", "image/png", "application/pdf"}
    
    for file in files:
        if file.content_type not in ALLOWED_MIME_TYPES:
            raise HTTPException(status_code=400, detail=f"Invalid file type for {file.filename}. Allowed types: JPEG, PNG, PDF.")
        if file.size and file.size > MAX_FILE_SIZE:
            raise HTTPException(status_code=400, detail=f"File {file.filename} is too large. Maximum size is 10MB.")
            
        meta = next((m for m in parsed_metadata if m.filename == file.filename), None)
        if meta:
            doc_type_resp = supabase.table("document_type").select("doc_id").ilike("name", meta.doc_name).execute()
            if not doc_type_resp.data:
                raise HTTPException(status_code=400, detail=f"Document type not found in database: {meta.doc_name}")
            
            doc_id = doc_type_resp.data[0]["doc_id"]
            
            file_bytes = await file.read()
            
            # 1. Verify Magic Bytes
            try:
                true_ext = get_secure_file_extension(file_bytes)
            except ValueError as e:
                raise HTTPException(status_code=400, detail=str(e))
                
            # 2. Generate secure random filename
            secure_filename = f"{uuid.uuid4().hex}.{true_ext}"
            file_path = f"users/{user_id}/{secure_filename}"
            
            content_type = "application/pdf" if true_ext == "pdf" else f"image/{'jpeg' if true_ext == 'jpg' else 'png'}"
            
            try:
                supabase.storage.from_("documents").upload(
                    file_path, 
                    file_bytes, 
                    file_options={"upsert": "true", "content-type": content_type}
                )
            except Exception as e:
                raise HTTPException(status_code=500, detail=f"Storage upload failed for {file.filename}: {str(e)}")
            
            doc_url = supabase.storage.from_("documents").get_public_url(file_path)
            
            # Determine document number to store (do not store Aadhaar; hash PAN for security)
            if meta.doc_name.lower() in ["aadhar card", "aadhaar card"]:
                doc_num_to_store = None
            elif meta.doc_name.lower() in ["pan card"]:
                doc_num_to_store = hash_document_number(meta.doc_number)
            else:
                doc_num_to_store = meta.doc_number

            # Manually check if document exists since there's no unique constraint for upsert
            try:
                existing = supabase.table("user_documents").select("user_id, doc_id").eq("user_id", user_id).eq("doc_id", doc_id).execute()
                
                if len(existing.data) > 0:
                    # Update existing record
                    res = supabase.table("user_documents").update({
                        "doc_number": doc_num_to_store,
                        "doc_url": doc_url
                    }).eq("user_id", user_id).eq("doc_id", doc_id).execute()
                else:
                    # Insert new record
                    res = supabase.table("user_documents").insert({
                        "user_id": user_id,
                        "doc_id": doc_id,
                        "doc_number": doc_num_to_store,
                        "doc_url": doc_url
                    }).execute()
                
                if res.data:
                    uploaded_docs.append(res.data[0])
            except Exception as e:
                raise HTTPException(status_code=500, detail=f"Database operation failed for {meta.doc_name}: {str(e)}")
            
    uploaded_filenames = {f.filename for f in files}
    for meta in parsed_metadata:
        if meta.filename not in uploaded_filenames:
            doc_type_resp = supabase.table("document_type").select("doc_id").ilike("name", meta.doc_name).execute()
            if doc_type_resp.data:
                doc_id = doc_type_resp.data[0]["doc_id"]
                
                if meta.doc_name.lower() in ["aadhar card", "aadhaar card"]:
                    doc_num_to_store = None
                elif meta.doc_name.lower() in ["pan card"]:
                    doc_num_to_store = hash_document_number(meta.doc_number)
                else:
                    doc_num_to_store = meta.doc_number
                    
                try:
                    existing = supabase.table("user_documents").select("user_id, doc_id").eq("user_id", user_id).eq("doc_id", doc_id).execute()
                    if len(existing.data) > 0:
                        res = supabase.table("user_documents").update({
                            "doc_number": doc_num_to_store,
                            "doc_url": "VERIFIED_DIGITALLY"
                        }).eq("user_id", user_id).eq("doc_id", doc_id).execute()
                    else:
                        res = supabase.table("user_documents").insert({
                            "user_id": user_id,
                            "doc_id": doc_id,
                            "doc_number": doc_num_to_store,
                            "doc_url": "VERIFIED_DIGITALLY"
                        }).execute()
                    if res.data:
                        uploaded_docs.append(res.data[0])
                except Exception as e:
                    print(f"Error recording verified doc {meta.doc_name}: {e}")

    return {"status": "success", "uploaded_documents": len(uploaded_docs)}


# 3. POST /auth/send-otp
@router.post("/send-otp")
async def send_otp(request: Request, payload: SendOTPRequest):
    clean_mobile, with_plus = get_mobile_variations(payload.mobile_number)
    
    # --- Supabase Rate Limiting for Phone Number ---
    # Check DB limit: max 3 OTP requests per phone per 10 minutes (600 seconds)
    ten_mins_ago = (datetime.now(timezone.utc) - timedelta(seconds=600)).isoformat()
    try:
        recent_otps = supabase.table("otp_codes").select("id").eq("mobile_number", clean_mobile).gte("created_at", ten_mins_ago).execute()
        if len(recent_otps.data) >= 50:
            raise HTTPException(status_code=429, detail="Phone rate limit exceeded: Maximum 50 OTP requests per 10 minutes.")
    except HTTPException:
        raise
    except Exception as e:
        print(f"[Warning] Failed to check OTP rate limit in Supabase: {e}")

    # --- BYPASS FOR SPECIFIC USER FROM ENV ---
    test_mobile = os.getenv("TEST_MOBILE_NUMBER")
    if test_mobile and clean_mobile == test_mobile:
        return {"status": "otp_sent"}
        
    # otp_code = "111111" 
    otp_code = str(random.randint(100000, 999999))   # Default OTP for testing  ye line comment h 
    
    # Calculate expiration time (e.g., 5 minutes from now)
    expires_at = (datetime.now(timezone.utc) + timedelta(minutes=5)).isoformat()
    
    # 1. Save OTP to DB
    clean_mobile, _ = get_mobile_variations(payload.mobile_number)
    try:
        supabase.table("otp_codes").insert({
            "mobile_number": clean_mobile, 
            "otp_hash": hash_otp(otp_code),
            "expires_at": expires_at
        }).execute()
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to save OTP to database: {str(e)}")
    
    # 2. Send SMS (Bypassed for testing)
    # ye line uncomment krni h baad me

    # success = True   
    success = await send_otp_sms(payload.mobile_number, otp_code)  
    
    if not success:
        raise HTTPException(status_code=500, detail="Failed to send SMS. Check terminal logs for Dovesoft API errors.")
        
    return {"status": "otp_sent"}


# 4. POST /auth/verify-otp
@router.post("/verify-otp")
@limiter.limit("5/minute")
async def verify_otp(request: Request, payload: VerifyOTPRequest):
    # 1. Fetch OTP from DB
    clean, with_plus = get_mobile_variations(payload.mobile_number)
    response = supabase.table("otp_codes").select("id, mobile_number, otp_hash, expires_at, failed_attempts, locked_until").or_(f"mobile_number.eq.{clean},mobile_number.eq.{with_plus}").order("created_at", desc=True).limit(1).execute()
    
    # --- BYPASS FOR SPECIFIC USER FROM ENV ---
    test_mobile = os.getenv("TEST_MOBILE_NUMBER", "").strip("'\"")
    test_otp = os.getenv("TEST_OTP", "").strip("'\"")
    
    is_bypass = False
    # Bypass ONLY if it's the test mobile number AND they entered the test OTP
    if test_mobile and test_otp and clean == test_mobile and payload.otp == test_otp:
        is_bypass = True
        
    if is_bypass:
        pass # Skip all OTP DB checks and expiration logic
    else:
        response = supabase.table("otp_codes").select("*").or_(f"mobile_number.eq.{clean},mobile_number.eq.{with_plus}").order("created_at", desc=True).limit(1).execute()
        
        if not response.data:
            raise HTTPException(status_code=400, detail="No OTP found for this number.")
            
        otp_record = response.data[0]
        
        # 2. Check if OTP matches
        if str(otp_record["otp_hash"]) != hash_otp(payload.otp):
            raise HTTPException(status_code=400, detail="Incorrect OTP.")
            
        # 3. Check expiration
        from datetime import datetime, timezone
        expires_at_str = otp_record["expires_at"]
        if expires_at_str.endswith("Z"):
            expires_at_str = expires_at_str[:-1] + "+00:00"
        
        expires_at = datetime.fromisoformat(expires_at_str)
        if datetime.now(timezone.utc) > expires_at:
            raise HTTPException(status_code=400, detail="OTP has expired.")
            
        # 4. Delete OTP after verification
        supabase.table("otp_codes").delete().eq("id", otp_record["id"]).execute()
        
    # 5. Fetch user_id and role to inject into token and response
    # Use 'clean' directly since otp_record might not exist if bypass is used
    user_response = supabase.table("users").select("*").or_(f"mobile_number.eq.{clean},mobile_number.eq.{with_plus}").execute()
    if not user_response.data:
        raise HTTPException(status_code=400, detail="User account not found. Please sign up.")
    
    user_data = user_response.data[0]
    if user_data.get("is_deactivated"):
        raise HTTPException(status_code=403, detail="Account has been deactivated. Please contact support.")
        
    user_id = user_data["user_id"]
    
    role_name = "worker"
    if user_data.get("role_id"):
        role_resp = supabase.table("roles").select("role_name").eq("role_id", user_data["role_id"]).execute()
        if role_resp.data:
            role_name = role_resp.data[0]["role_name"].lower()
    
    # Mark user as verified upon successful login
    mark_user_verified(user_id)
    
    access_token = create_access_token({"sub": user_id})
    refresh_token = create_refresh_token({"sub": user_id})
    return {"status": "login_success", "token": access_token, "refresh_token": refresh_token, "role": role_name}


# 5. POST /auth/verify-and-signup
@router.post("/verify-and-signup")
@limiter.limit("5/minute")
async def verify_and_signup(
    request: Request,
    mobile_number: str = Form(...),
    otp: str = Form(...),
    user_details: str = Form(..., description="JSON string of SignupRequest"),
    metadata: str = Form(..., description="JSON array of DocumentMetadata"),
    files: List[UploadFile] = File(...)
):
    # 1. Verify OTP from DB
    clean, with_plus = get_mobile_variations(mobile_number)
    otp_resp = supabase.table("otp_codes").select("id, mobile_number, otp_hash, expires_at, failed_attempts, locked_until").or_(f"mobile_number.eq.{clean},mobile_number.eq.{with_plus}").order("created_at", desc=True).limit(1).execute()
    
    # --- BYPASS FOR SPECIFIC USER OR UNIVERSAL OTP FROM ENV ---
    test_mobile = os.getenv("TEST_MOBILE_NUMBER", "").strip("'\"")
    test_otp = os.getenv("TEST_OTP", "").strip("'\"")
    
    is_bypass = False
    # Bypass ONLY if it's the test mobile number AND they entered the test OTP
    if test_mobile and test_otp and clean == test_mobile and otp == test_otp:
        is_bypass = True
        
    if is_bypass:
        pass # Skip all OTP DB checks and expiration logic
    else:
        if not otp_resp.data:
            raise HTTPException(status_code=400, detail="No OTP found for this number.")
            
        otp_record = otp_resp.data[0]
        
        # Check if locked
        locked_until = otp_record.get("locked_until")
        if locked_until:
            if locked_until.endswith("Z"):
                locked_until = locked_until[:-1] + "+00:00"
            locked_dt = datetime.fromisoformat(locked_until)
            if datetime.now(timezone.utc) < locked_dt:
                raise HTTPException(status_code=403, detail="Account locked due to too many failed attempts. Try again in 2 minutes.")
        
        if str(otp_record["otp_hash"]) != hash_otp(otp):
            failed_attempts = otp_record.get("failed_attempts", 0) + 1
            update_data = {"failed_attempts": failed_attempts}
            if failed_attempts >= 5:
                update_data["locked_until"] = (datetime.now(timezone.utc) + timedelta(seconds=120)).isoformat()
            supabase.table("otp_codes").update(update_data).eq("id", otp_record["id"]).execute()
            
            if failed_attempts >= 5:
                raise HTTPException(status_code=403, detail="Too many failed attempts. Account locked for 2 minutes.")
            raise HTTPException(status_code=400, detail="Incorrect OTP.")
            
        expires_at_str = otp_record["expires_at"]
        if expires_at_str.endswith("Z"):
            expires_at_str = expires_at_str[:-1] + "+00:00"
        
        expires_at = datetime.fromisoformat(expires_at_str)
        if datetime.now(timezone.utc) > expires_at:
            raise HTTPException(status_code=400, detail="OTP has expired.")
            
        # Delete OTP after verification
        supabase.table("otp_codes").delete().eq("id", otp_record["id"]).execute()
    
    # 2. Parse User Details
    try:
        user_data = json.loads(user_details)
        user_data["mobile_number"] = mobile_number # Add mobile number for validation
        
        # Convert empty strings to None for optional fields to pass Pydantic validation
        for key, value in user_data.items():
            if value == "":
                user_data[key] = None
                
        payload = SignupRequest(**user_data)
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"Invalid user details JSON: {str(e)}")
        
    # 3. Create User
    role_response = supabase.table("roles").select("role_id").ilike("role_name", "worker").execute()
    if not role_response.data:
        raise HTTPException(status_code=500, detail="Default worker role not found.")
    role_id = role_response.data[0]["role_id"]
    
    user_dict = {
        "mobile_number": clean, # Use normalized mobile number
        "first_name": payload.first_name,
        "last_name": payload.last_name,
        "email": payload.email,
        "address": payload.address,
        "city": payload.city,
        "state": payload.state,
        "pincode": payload.pincode,
        "dob": payload.dob,
        "gender": payload.gender,
        "upi_id": payload.upi_id,
        "alternate_number": payload.alternate_number,
        "bank_account_number": payload.bank_account_number,
        "ifsc_code": payload.ifsc_code,
        "role_id": role_id
    }
    user_dict = {k: v for k, v in user_dict.items() if v is not None and v != ""}
    
    try:
        user_res = supabase.table("users").insert(user_dict).execute()
        user_id = user_res.data[0]["user_id"]
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"Failed to create user: {str(e)}")
        
    # 4. Upload Documents
    try:
        meta_list = json.loads(metadata)
        parsed_metadata = [DocumentMetadata(**m) for m in meta_list]
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"Invalid metadata JSON: {str(e)}")

    uploaded_docs = []
    
    MAX_FILE_SIZE = 10 * 1024 * 1024  # 10 MB
    ALLOWED_MIME_TYPES = {"image/jpeg", "image/jpg", "image/png", "application/pdf"}
    
    for file in files:
        mime_type = file.content_type.lower() if file.content_type else ""
        ext = file.filename.lower().split('.')[-1] if file.filename else ""
        is_valid = mime_type in ALLOWED_MIME_TYPES or ext in ["jpg", "jpeg", "png", "pdf"]
        
        if not is_valid:
            raise HTTPException(status_code=400, detail=f"Invalid file type for {file.filename} (MIME: {mime_type}). Allowed types: JPEG, JPG, PNG, PDF.")
        if file.size and file.size > MAX_FILE_SIZE:
            raise HTTPException(status_code=400, detail=f"File {file.filename} is too large. Maximum size is 10MB.")
            
        meta = next((m for m in parsed_metadata if m.filename == file.filename), None)
        if meta:
            doc_type_resp = supabase.table("document_type").select("doc_id").ilike("name", meta.doc_name).execute()
            if not doc_type_resp.data:
                raise HTTPException(status_code=400, detail=f"Document type not found in database: {meta.doc_name}")
            
            doc_id = doc_type_resp.data[0]["doc_id"]
            file_bytes = await file.read()
            
            # 1. Verify Magic Bytes
            try:
                true_ext = get_secure_file_extension(file_bytes)
            except ValueError as e:
                raise HTTPException(status_code=400, detail=str(e))
                
            # 2. Generate secure random filename
            secure_filename = f"{uuid.uuid4().hex}.{true_ext}"
            file_path = f"users/{user_id}/{secure_filename}"
            
            content_type = "application/pdf" if true_ext == "pdf" else f"image/{'jpeg' if true_ext == 'jpg' else 'png'}"
            
            try:
                supabase.storage.from_("documents").upload(
                    file_path, 
                    file_bytes, 
                    file_options={"upsert": "true", "content-type": content_type}
                )
            except Exception as e:
                raise HTTPException(status_code=500, detail=f"Storage upload failed for {file.filename}: {str(e)}")
            
            doc_url = supabase.storage.from_("documents").get_public_url(file_path)
            
            # Determine document number to store (do not store Aadhaar; hash PAN for security)
            if meta.doc_name.lower() in ["aadhar card", "aadhaar card"]:
                doc_num_to_store = None
            elif meta.doc_name.lower() in ["pan card"]:
                doc_num_to_store = hash_document_number(meta.doc_number)
            else:
                doc_num_to_store = meta.doc_number

            try:
                existing = supabase.table("user_documents").select("user_id, doc_id").eq("user_id", user_id).eq("doc_id", doc_id).execute()
                if len(existing.data) > 0:
                    res = supabase.table("user_documents").update({
                        "doc_number": doc_num_to_store,
                        "doc_url": doc_url
                    }).eq("user_id", user_id).eq("doc_id", doc_id).execute()
                else:
                    res = supabase.table("user_documents").insert({
                        "user_id": user_id,
                        "doc_id": doc_id,
                        "doc_number": doc_num_to_store,
                        "doc_url": doc_url
                    }).execute()
                
                if res.data:
                    uploaded_docs.append(res.data[0])
            except Exception as e:
                raise HTTPException(status_code=500, detail=f"Database operation failed for {meta.doc_name}: {str(e)}")
                
    # Also record digitally verified documents (Aadhaar, PAN) that didn't have file uploads
    uploaded_filenames = {f.filename for f in files}
    for meta in parsed_metadata:
        if meta.filename not in uploaded_filenames:
            doc_type_resp = supabase.table("document_type").select("doc_id").ilike("name", meta.doc_name).execute()
            if doc_type_resp.data:
                doc_id = doc_type_resp.data[0]["doc_id"]
                
                if meta.doc_name.lower() in ["aadhar card", "aadhaar card"]:
                    doc_num_to_store = None
                elif meta.doc_name.lower() in ["pan card"]:
                    doc_num_to_store = hash_document_number(meta.doc_number)
                else:
                    doc_num_to_store = meta.doc_number

                try:
                    existing = supabase.table("user_documents").select("user_id, doc_id").eq("user_id", user_id).eq("doc_id", doc_id).execute()
                    if len(existing.data) > 0:
                        res = supabase.table("user_documents").update({
                            "doc_number": doc_num_to_store,
                            "doc_url": "VERIFIED_DIGITALLY"
                        }).eq("user_id", user_id).eq("doc_id", doc_id).execute()
                    else:
                        res = supabase.table("user_documents").insert({
                            "user_id": user_id,
                            "doc_id": doc_id,
                            "doc_number": doc_num_to_store,
                            "doc_url": "VERIFIED_DIGITALLY"
                        }).execute()
                    if res.data:
                        uploaded_docs.append(res.data[0])
                except Exception as e:
                    print(f"Error recording verified document {meta.doc_name}: {e}")
                    
    access_token = create_access_token({"sub": user_id})
    refresh_token = create_refresh_token({"sub": user_id})
    return {"status": "login_success", "token": access_token, "refresh_token": refresh_token, "user_id": user_id, "uploaded_documents": len(uploaded_docs), "role": "worker"}


@router.post("/delete-account")
async def request_account_deletion(payload: DeleteAccountRequest, user_id: str = Depends(get_current_user)):
    try:
        # Fetch user details first
        user_res = supabase.table("users").select("*").eq("user_id", user_id).execute()
        if user_res.data:
            user = user_res.data[0]
            
            # Format address
            address_parts = [user.get("address"), user.get("city"), user.get("state")]
            full_address = ", ".join(part for part in address_parts if part)

            # Insert into deactivated_users table
            supabase.table("deactivated_users").insert({
                "user_id": user_id,
                "user_name": f"{user.get('first_name', '')} {user.get('last_name', '')}".strip(),
                "email": user.get("email"),
                "phone_number": user.get("mobile_number"),
                "address": full_address,
                "date_of_joining": user.get("created_at"),
                "avg_ratings": user.get("ratings")
            }).execute()

        # Mark user as deactivated
        supabase.table("users").update({"is_deactivated": True}).eq("user_id", user_id).execute()
        
        # Insert deletion request
        supabase.table("account_deletion_requests").insert({
            "user_id": user_id,
            "reason": payload.reason,
            "status": "pending"
        }).execute()
        
        return {"status": "success", "message": "Account deletion requested successfully. Account deactivated."}
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to process deletion request: {str(e)}")

@router.post("/refresh")
async def refresh_token(payload: RefreshTokenRequest):
    try:
        token_payload = jwt.decode(payload.refresh_token, SECRET_KEY, algorithms=[ALGORITHM])
        user_id: str = token_payload.get("sub")
        token_type: str = token_payload.get("token_type")
        
        if token_type != "refresh":
            raise HTTPException(
                status_code=401,
                detail="Invalid token type. Expected refresh token.",
            )
            
        if user_id is None:
            raise HTTPException(
                status_code=401,
                detail="Token does not contain a user ID",
            )
            
        # Check if user is deactivated or doesn't exist anymore
        user_response = supabase.table("users").select("is_deactivated").eq("user_id", user_id).execute()
        if not user_response.data:
            raise HTTPException(status_code=401, detail="User not found")
        if user_response.data[0].get("is_deactivated"):
            raise HTTPException(status_code=401, detail="Account has been deactivated")
            
        # Generate new access token
        new_access_token = create_access_token({"sub": user_id})
        
        return {"status": "success", "token": new_access_token}
        
    except jwt.ExpiredSignatureError:
        raise HTTPException(
            status_code=401,
            detail="Refresh token has expired. Please log in again.",
        )
    except jwt.InvalidTokenError:
        raise HTTPException(
            status_code=401,
            detail="Invalid refresh token",
        )

@router.post("/login-password")
@limiter.limit("10/minute")
async def login_with_password(request: Request, payload: LoginPasswordRequest):
    identifier = payload.identifier.strip()
    
    user_cols = "user_id, email, mobile_number, is_deactivated, password_hash, role_id"
    if "@" in identifier:
        user_response = supabase.table("users").select(user_cols).eq("email", identifier).execute()
    else:
        clean, with_plus = get_mobile_variations(identifier)
        user_response = supabase.table("users").select(user_cols).or_(f"mobile_number.eq.{clean},mobile_number.eq.{with_plus}").execute()
        
    if not user_response.data:
        raise HTTPException(status_code=400, detail="User account not found.")
        
    user_data = user_response.data[0]
    if user_data.get("is_deactivated"):
        raise HTTPException(status_code=403, detail="Account has been deactivated. Please contact support.")
        
    # Temporary password logic until column is added in Supabase
    stored_password = user_data.get("password_hash")
    if stored_password:
        if not verify_password(stored_password, payload.password): 
            raise HTTPException(status_code=400, detail="Incorrect password.")
    else:
        if payload.password != "admin123":
            raise HTTPException(status_code=400, detail="Incorrect password. (Try 'admin123' for test accounts without password_hash)")

    user_id = user_data["user_id"]
    
    role_name = "worker"
    if user_data.get("role_id"):
        role_resp = supabase.table("roles").select("role_name").eq("role_id", user_data["role_id"]).execute()
        if role_resp.data:
            role_name = role_resp.data[0]["role_name"].lower()
    
    mark_user_verified(user_id)
    
    access_token = create_access_token({"sub": user_id})
    refresh_token = create_refresh_token({"sub": user_id})
    return {"status": "login_success", "token": access_token, "refresh_token": refresh_token, "role": role_name}


@router.post("/forgot-password")
@limiter.limit("5/minute")
async def forgot_password(request: Request, payload: ForgotPasswordRequest):
    identifier = payload.identifier.strip()
    if "@" in identifier:
        user_response = supabase.table("users").select("user_id, email, role_id").eq("email", identifier).execute()
    else:
        clean, with_plus = get_mobile_variations(identifier)
        user_response = supabase.table("users").select("user_id, email, role_id").or_(f"mobile_number.eq.{clean},mobile_number.eq.{with_plus}").execute()

    if not user_response.data:
        raise HTTPException(status_code=400, detail="Account not found with this email or mobile number.")
    
    user_data = user_response.data[0]
    user_id = user_data["user_id"]
    email = user_data.get("email")
    role_id = user_data.get("role_id")
    
    is_finance = False
    if role_id:
        role_resp = supabase.table("roles").select("role_name").eq("role_id", role_id).execute()
        if role_resp.data and role_resp.data[0]["role_name"].lower() == "finance":
            is_finance = True
            
    if not is_finance:
        raise HTTPException(status_code=403, detail="Only Finance users can reset their password here.")
        
    if not email:
        raise HTTPException(status_code=400, detail="No email address associated with this account. Please contact support.")
    
    # Create a 15-minute reset token
    expire = datetime.now(timezone.utc) + timedelta(minutes=15)
    to_encode = {"sub": user_id, "exp": expire, "token_type": "reset_password"}
    reset_token = jwt.encode(to_encode, SECRET_KEY, algorithm=ALGORITHM)
    
    # Determine the frontend URL based on the request host/origin/referer
    raw_origin = request.headers.get("origin") or request.headers.get("referer")
    if raw_origin:
        origin_clean = raw_origin.split("?")[0].rstrip("/")
        if "/forgot-password" in origin_clean:
            origin_clean = origin_clean.replace("/forgot-password", "")
        reset_link = f"{origin_clean}/reset-password?token={reset_token}"
    else:
        # Fallback to local dev
        reset_link = f"http://localhost:3000/reset-password?token={reset_token}"
    
    # Send actual SMTP/Resend email
    email_sent, email_msg = send_password_reset_email(email, reset_link)
    if not email_sent:
        logger.warning(f"[ForgotPassword] Email sending failed: {email_msg}")
    
    return {"status": "success", "message": f"Password reset link has been sent to {email}."}

@router.post("/reset-password")
@limiter.limit("5/minute")
async def reset_password(request: Request, payload: ResetPasswordRequest):
    try:
        token_payload = jwt.decode(payload.token, SECRET_KEY, algorithms=[ALGORITHM])
        user_id: str = token_payload.get("sub")
        token_type: str = token_payload.get("token_type")
        
        if token_type != "reset_password":
            raise HTTPException(status_code=401, detail="Invalid token type.")
            
    except jwt.ExpiredSignatureError:
        raise HTTPException(status_code=401, detail="Reset token has expired.")
    except jwt.InvalidTokenError:
        raise HTTPException(status_code=401, detail="Invalid reset token.")
        
    hashed_pwd = hash_password(payload.new_password)
    
    try:
        supabase.table("users").update({"password_hash": hashed_pwd}).eq("user_id", user_id).execute()
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to update password: {str(e)}")
        
    return {"status": "success", "message": "Password reset successfully. You can now login."}

@router.post("/change-password")
async def change_password(payload: ChangePasswordRequest, user_id: str = Depends(get_current_user)):
    user_response = supabase.table("users").select("password_hash").eq("user_id", user_id).execute()
    if not user_response.data:
        raise HTTPException(status_code=404, detail="User not found.")
        
    stored_password = user_response.data[0].get("password_hash")
    
    if stored_password:
        if not verify_password(stored_password, payload.current_password):
            raise HTTPException(status_code=400, detail="Incorrect current password.")
    else:
        if payload.current_password != "admin123":
            raise HTTPException(status_code=400, detail="Incorrect current password.")
            
    hashed_pwd = hash_password(payload.new_password)
    
    try:
        supabase.table("users").update({"password_hash": hashed_pwd}).eq("user_id", user_id).execute()
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to update password: {str(e)}")
        
    return {"status": "success", "message": "Password changed successfully."}

async def post_cashfree_with_retry(url: str, headers: dict, data: dict, retries: int = 2) -> httpx.Response:
    """Calls Cashfree verification API with automatic retry on transient 502/503/504 or timeouts."""
    import asyncio
    last_response = None
    for attempt in range(retries + 1):
        try:
            async with httpx.AsyncClient(timeout=30.0) as client:
                response = await client.post(url, headers=headers, json=data)
            if response.status_code not in (502, 503, 504):
                return response
            last_response = response
            print(f"[CASHFREE RETRY] Status {response.status_code} on attempt {attempt + 1} for {url}")
        except httpx.TimeoutException:
            print(f"[CASHFREE TIMEOUT] Attempt {attempt + 1} timed out for {url}")
            if attempt == retries:
                raise HTTPException(
                    status_code=503,
                    detail="Verification server is temporarily unavailable. Please upload your document photo as a backup."
                )
        if attempt < retries:
            await asyncio.sleep(1.5)

    # All retries exhausted on 502/503/504
    raise HTTPException(
        status_code=503,
        detail=f"Cashfree ({last_response.status_code}): Verification server is temporarily unavailable. Please upload your document photo as a backup."
    )


@router.post("/kyc/aadhaar/send-otp")
async def kyc_aadhaar_send_otp(payload: AadhaarSendOTPRequest):
    CASHFREE_CLIENT_ID = os.getenv("CASHFREE_CLIENT_ID", "")
    CASHFREE_CLIENT_SECRET = os.getenv("CASHFREE_CLIENT_SECRET", "")
    CASHFREE_BASE_URL = os.getenv("CASHFREE_BASE_URL", "https://sandbox.cashfree.com/verification")
    
    url = f"{CASHFREE_BASE_URL}/offline-aadhaar/otp"
    headers = {
        "x-client-id": CASHFREE_CLIENT_ID.strip(),
        "x-client-secret": CASHFREE_CLIENT_SECRET.strip(),
        "x-api-version": "2023-10-10",
        "Content-Type": "application/json"
    }
    data = {
        "aadhaar_number": payload.aadhaar_number
    }
    
    try:
        response = await post_cashfree_with_retry(url, headers, data)
        if response.status_code == 200:
            res_data = response.json()
            print(f"[CASHFREE AADHAAR OTP SUCCESS] Mobile (Signup/User): {payload.mobile_number or 'Not provided'} | Cashfree/UIDAI Response: {json.dumps(res_data)}")
            return res_data
        else:
            print(f"[CASHFREE AADHAAR OTP ERROR] Mobile (Signup/User): {payload.mobile_number or 'Not provided'} | Status: {response.status_code} | URL: {url} | Body: {response.text}")
            try:
                error_data = response.json()
                error_msg = error_data.get("message") or error_data.get("subCode") or "Verification failed"
            except:
                error_msg = response.text
            status_out = 409 if response.status_code == 409 else 400
            raise HTTPException(status_code=status_out, detail=f"Cashfree ({response.status_code}): {error_msg}")
    except HTTPException:
        raise
    except Exception as e:
        print(f"[CASHFREE AADHAAR OTP EXCEPTION] {str(e)}")
        raise HTTPException(status_code=503, detail=f"Aadhaar OTP service unavailable: {str(e)}")

@router.post("/kyc/aadhaar/verify-otp")
async def kyc_aadhaar_verify_otp(payload: AadhaarVerifyOTPRequest):
    CASHFREE_CLIENT_ID = os.getenv("CASHFREE_CLIENT_ID", "")
    CASHFREE_CLIENT_SECRET = os.getenv("CASHFREE_CLIENT_SECRET", "")
    CASHFREE_BASE_URL = os.getenv("CASHFREE_BASE_URL", "https://sandbox.cashfree.com/verification")
    
    url = f"{CASHFREE_BASE_URL}/offline-aadhaar/verify"
    headers = {
        "x-client-id": CASHFREE_CLIENT_ID.strip(),
        "x-client-secret": CASHFREE_CLIENT_SECRET.strip(),
        "x-api-version": "2023-10-10",
        "Content-Type": "application/json"
    }
    data = {
        "otp": payload.otp,
        "ref_id": payload.ref_id
    }
    
    try:
        response = await post_cashfree_with_retry(url, headers, data)
        if response.status_code == 200:
            print(f"[CASHFREE AADHAAR VERIFY SUCCESS] Status: {response.status_code} | Body: {response.text}")
            return response.json()
        else:
            print(f"[CASHFREE AADHAAR VERIFY ERROR] Status: {response.status_code} | URL: {url} | Body: {response.text}")
            try:
                error_data = response.json()
                error_msg = error_data.get("message") or error_data.get("subCode") or "OTP Verification failed"
            except:
                error_msg = response.text
            status_out = 409 if response.status_code == 409 else 400
            raise HTTPException(status_code=status_out, detail=f"Cashfree ({response.status_code}): {error_msg}")
    except HTTPException:
        raise
    except Exception as e:
        print(f"[CASHFREE AADHAAR VERIFY EXCEPTION] {str(e)}")
        raise HTTPException(status_code=503, detail=f"Aadhaar verification service unavailable: {str(e)}")

@router.post("/kyc/pan/verify")
async def kyc_pan_verify(payload: PanVerifyRequest):
    CASHFREE_CLIENT_ID = os.getenv("CASHFREE_CLIENT_ID", "")
    CASHFREE_CLIENT_SECRET = os.getenv("CASHFREE_CLIENT_SECRET", "")
    CASHFREE_BASE_URL = os.getenv("CASHFREE_BASE_URL", "https://sandbox.cashfree.com/verification")
    
    url = f"{CASHFREE_BASE_URL}/pan"
    headers = {
        "x-client-id": CASHFREE_CLIENT_ID.strip(),
        "x-client-secret": CASHFREE_CLIENT_SECRET.strip(),
        "x-api-version": "2023-10-10",
        "Content-Type": "application/json"
    }
    data = {
        "pan": payload.pan.strip().upper()
    }
    if payload.name:
        data["name"] = payload.name.strip()
        
    try:
        response = await post_cashfree_with_retry(url, headers, data)
        if response.status_code == 200:
            res_json = response.json()
            print(f"[CASHFREE PAN SUCCESS] Status: {response.status_code} | Body: {response.text}")
            if res_json.get("valid") is False or res_json.get("status") == "INVALID":
                raise HTTPException(status_code=400, detail=res_json.get("message") or "Invalid PAN Card.")
            return res_json
        else:
            print(f"[CASHFREE PAN ERROR] Status: {response.status_code} | URL: {url} | Body: {response.text}")
            try:
                error_data = response.json()
                error_msg = error_data.get("message") or error_data.get("subCode") or "PAN verification failed"
            except:
                error_msg = response.text
            status_out = 409 if response.status_code == 409 else 400
            raise HTTPException(status_code=status_out, detail=f"Cashfree ({response.status_code}): {error_msg}")
    except HTTPException:
        raise
    except Exception as e:
        print(f"[CASHFREE PAN EXCEPTION] {str(e)}")
        raise HTTPException(status_code=503, detail=f"PAN verification service unavailable: {str(e)}")

