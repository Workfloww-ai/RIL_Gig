import React, { useState, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  SafeAreaView,
  ScrollView,
  TouchableOpacity,
  Modal,
  TextInput,
  Image,
  Alert,
  Platform,
  Linking,
  ActivityIndicator,
  BackHandler,
} from 'react-native';
import { useRouter, useFocusEffect } from 'expo-router';
import { Ionicons, Feather, MaterialIcons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuthStore } from '../../src/store/authStore';
import { apiClient } from '../../src/api/client';
import RaiseRequestModal from '../../src/components/RaiseRequestModal';
import { NotificationBell } from '../../src/components/NotificationBell';

// Data Interfaces
interface AcceptanceStatus {
  timeLabel: string;
  expectedTime: string;
  status: 'DONE' | 'IN_PROGRESS' | 'PENDING';
  completedTime?: string;
}

interface AcceptedWorker {
  id: string;
  name: string;
  role: string;
  avatarUrl?: string;
  assignment_id?: string;
  mobile_number?: string;
  status: 'Review Pending' | 'En Route' | 'On Site' | 'Confirmed' | 'Completed';
  acceptances: {
    t90: AcceptanceStatus;
    t45: AcceptanceStatus;
    onArrival: AcceptanceStatus;
  };
  rating?: {
    score: number;
    tags: string[];
    feedback?: string;
  };
}

interface JobRequest {
  id: string;
  title: string;
  shiftTime: string;
  status: 'Pending Approval' | 'Active' | 'Filled' | 'Completed';
  workersNeeded: number;
  workersFilled: number;
  compensation: number;
  acceptedWorkers: AcceptedWorker[];
}

export default function StoreManagerDashboard() {
  const router = useRouter();

  useFocusEffect(
    useCallback(() => {
      const onBackPress = () => {
        BackHandler.exitApp();
        return true;
      };

      const subscription = BackHandler.addEventListener('hardwareBackPress', onBackPress);

      return () => subscription.remove();
    }, [])
  );
  const logout = useAuthStore((state) => state.logout);
  const insets = useSafeAreaInsets();

  // Navigation tab state: 'home' | 'requests' | 'profile'
  const [activeTab, setActiveTab] = useState<'home' | 'requests' | 'profile'>('home');
  const [userProfile, setUserProfile] = useState<{ first_name: string; last_name: string; role_name?: string } | null>(null);
  const [managerStoreName, setManagerStoreName] = useState<string>('Loading store...');

  useEffect(() => {
    const fetchProfile = async () => {
      try {
        const res = await apiClient.get('/auth/me');
        if (res?.data) setUserProfile(res.data);
      } catch (err) {
        console.error('Failed to load profile in dashboard', err);
      }
    };
    fetchProfile();
  }, []);

  // Interactive Expandable Jobs State (ID of expanded job card, defaults to 'job-1')
  const [expandedJobId, setExpandedJobId] = useState<string | null>('job-1');

  // Dismissed Alerts State
  const [dismissedAlerts, setDismissedAlerts] = useState<Record<string, boolean>>({});

  // Modal States
  const [showStatusModal, setShowStatusModal] = useState(false);
  const [statusModalContent, setStatusModalContent] = useState({ title: '', message: '', type: 'success' });
  const [isRaiseModalOpen, setIsRaiseModalOpen] = useState(false);
  const [isRatingModalOpen, setIsRatingModalOpen] = useState(false);
  const [selectedWorker, setSelectedWorker] = useState<AcceptedWorker | null>(null);

  // OTP Verification State
  const [isOtpModalOpen, setIsOtpModalOpen] = useState(false);
  const [otpWorkerId, setOtpWorkerId] = useState<string>('');
  const [otpAssignmentId, setOtpAssignmentId] = useState<string>('');
  const [otpInput, setOtpInput] = useState<string>('');
  const [verifyingOtp, setVerifyingOtp] = useState<boolean>(false);

  const handleOpenOtpModal = (workerId: string, assignmentId: string) => {
    setOtpWorkerId(workerId);
    setOtpAssignmentId(assignmentId);
    setOtpInput('');
    setIsOtpModalOpen(true);
  };

  const handleVerifyOtp = async () => {
    if (otpInput.length !== 4) {
      setStatusModalContent({ title: 'Invalid', message: 'OTP must be 4 digits', type: 'error' });
      setShowStatusModal(true);
      return;
    }
    setVerifyingOtp(true);
    try {
      await apiClient.post(`/jobs/manager/jobs/assignment/${otpAssignmentId}/verify-otp`, {
        otp_code: otpInput,
        worker_id: otpWorkerId
      });
      setStatusModalContent({ title: 'Success', message: 'Job started successfully', type: 'success' });
      setShowStatusModal(true);
      setIsOtpModalOpen(false);
      fetchRequests();
    } catch (err: any) {
      setStatusModalContent({ title: 'Error', message: err.response?.data?.detail || 'Failed to verify OTP', type: 'error' });
      setShowStatusModal(true);
    } finally {
      setVerifyingOtp(false);
    }
  };

  // Rating Form State
  const [ratingScore, setRatingScore] = useState<number>(5);
  const [selectedTags, setSelectedTags] = useState<string[]>(['On-Time Arrival', 'High Efficiency']);
  const [feedbackText, setFeedbackText] = useState<string>('');
  const [submittingRating, setSubmittingRating] = useState<boolean>(false);

  // Extend Job State
  const [isExtendModalOpen, setIsExtendModalOpen] = useState(false);
  const [extendHours, setExtendHours] = useState(1);
  const [submittingExtension, setSubmittingExtension] = useState(false);

  // Job data state
  const [jobsList, setJobsList] = useState<any[]>([]);
  const [offset, setOffset] = useState(0);
  const [hasMore, setHasMore] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [counts, setCounts] = useState({ today: 0, upcoming: 0, past: 0, pending: 0, approved: 0, declined: 0 });

  // Accordion State
  const [expandedSections, setExpandedSections] = useState({
    today: true,
    upcoming: false,
    past: false,
    pending: false,
    declined: false,
    req_approved: false
  });

  const toggleSection = (section: 'today' | 'upcoming' | 'past' | 'pending' | 'declined' | 'req_approved') => {
    setExpandedSections(prev => ({
      ...prev,
      [section]: !prev[section]
    }));
  };

  // Sort State
  const [sortOption, setSortOption] = useState<'date_desc' | 'date_asc' | 'open_first' | 'closed_first'>('date_asc');
  const [isSortModalOpen, setIsSortModalOpen] = useState(false);

  // Available Jobs and Stores for Modal
  const [isJobModalOpen, setIsJobModalOpen] = useState(false);
  const [availableJobs, setAvailableJobs] = useState<any[]>([]);
  const [selectedJob, setSelectedJob] = useState<any>(null);

  const sortedJobsList = React.useMemo(() => {
    return [...jobsList].sort((a, b) => {
      if (sortOption === 'date_desc') {
        const dateA = new Date(a.shift_date || 0).getTime();
        const dateB = new Date(b.shift_date || 0).getTime();
        return dateB - dateA;
      }
      if (sortOption === 'date_asc') {
        const dateA = new Date(a.shift_date || 0).getTime();
        const dateB = new Date(b.shift_date || 0).getTime();
        return dateA - dateB;
      }
      if (sortOption === 'open_first') {
        const isAOpen = a.request_status?.toLowerCase() === 'open' ? 1 : 0;
        const isBOpen = b.request_status?.toLowerCase() === 'open' ? 1 : 0;
        if (isAOpen !== isBOpen) return isBOpen - isAOpen;
        const dateA = new Date(a.shift_date || 0).getTime();
        const dateB = new Date(b.shift_date || 0).getTime();
        return dateA - dateB; // secondary sort by date (ascending)
      }
      if (sortOption === 'closed_first') {
        const isAClosed = a.request_status?.toLowerCase() === 'closed' ? 1 : 0;
        const isBClosed = b.request_status?.toLowerCase() === 'closed' ? 1 : 0;
        if (isAClosed !== isBClosed) return isBClosed - isAClosed;
        const dateA = new Date(a.shift_date || 0).getTime();
        const dateB = new Date(b.shift_date || 0).getTime();
        return dateA - dateB; // secondary sort by date (ascending)
      }
      return 0;
    });
  }, [jobsList, sortOption]);

  const fetchRequests = async (loadMore = false) => {
    if (loadMore && (!hasMore || loadingMore)) return;
    try {
      if (loadMore) setLoadingMore(true);

      const currentOffset = loadMore ? offset + 20 : 0;
      const res = await apiClient.get(`/jobs/manager/requests?limit=20&offset=${currentOffset}`);
      if (res.data) {
        if (res.data.requests) {
          const newRequests = res.data.requests;
          setHasMore(res.data.has_more ?? newRequests.length >= 20);

          if (res.data.counts) {
            setCounts(res.data.counts);
          }

          if (loadMore) {
            setJobsList(prev => {
              const combined = [...prev, ...newRequests];
              const uniqueMap = new Map();
              combined.forEach(job => {
                if (job.request_id) {
                  uniqueMap.set(job.request_id, job);
                }
              });
              const unique = Array.from(uniqueMap.values());
              return unique.sort((a: any, b: any) => {
                const dateA = new Date(a.shift_date || 0).getTime();
                const dateB = new Date(b.shift_date || 0).getTime();
                return dateA - dateB;
              });
            });
            setOffset(currentOffset);
          } else {
            const uniqueMap = new Map();
            newRequests.forEach((job: any) => {
              if (job.request_id) {
                uniqueMap.set(job.request_id, job);
              }
            });
            const unique = Array.from(uniqueMap.values());
            const sortedJobs = unique.sort((a: any, b: any) => {
              const dateA = new Date(a.shift_date || 0).getTime();
              const dateB = new Date(b.shift_date || 0).getTime();
              return dateA - dateB;
            });
            setJobsList(sortedJobs);
            setOffset(0);
          }
        }
        if (res.data.store_name) setManagerStoreName(res.data.store_name);
        else setManagerStoreName('Unassigned Store');
      }
    } catch (error) {
      console.error('Failed to fetch manager requests', error);
    } finally {
      if (loadMore) setLoadingMore(false);
    }
  };

  useEffect(() => {
    const fetchData = async () => {
      await fetchRequests();
    };
    fetchData();
  }, []);


  // Toggle expandable job card
  const toggleExpandJob = (jobId: string) => {
    setExpandedJobId(expandedJobId === jobId ? null : jobId);
  };

  // Handle open rating modal
  const handleOpenRating = (worker: AcceptedWorker) => {
    setSelectedWorker(worker);
    setRatingScore(worker.rating?.score || 5);
    setSelectedTags(worker.rating?.tags || ['On-Time Arrival', 'High Efficiency']);
    setFeedbackText(worker.rating?.feedback || '');
    setIsRatingModalOpen(true);
  };

  // Submit Rating
  const handleSubmitRating = async () => {
    if (!selectedWorker) return;
    setSubmittingRating(true);
    try {
      await apiClient.post(`/jobs/manager/jobs/assignment/${selectedWorker.assignment_id}/complete`, {
        rating_score: ratingScore,
        rating_tags: selectedTags,
        rating_feedback: feedbackText
      });

      setIsRatingModalOpen(false);
      setSelectedWorker(null);
      setStatusModalContent({ title: 'Success', message: 'Thank you! The SahYogi performance has been rated and shift is completed.', type: 'success' });
      setShowStatusModal(true);
      fetchRequests();
    } catch (err: any) {
      setStatusModalContent({ title: 'Error', message: err.response?.data?.detail || 'Failed to submit rating', type: 'error' });
      setShowStatusModal(true);
    } finally {
      setSubmittingRating(false);
    }
  };

  const handleExtendJob = async () => {
    if (!selectedWorker) return;
    setSubmittingExtension(true);
    try {
      await apiClient.post(`/jobs/manager/jobs/assignment/${selectedWorker.assignment_id}/extend`, { hours: extendHours });
      setIsExtendModalOpen(false);
      setStatusModalContent({ title: 'Success', message: 'Job extension request sent to the SahYogi.', type: 'success' });
      setShowStatusModal(true);
      fetchRequests();
    } catch (err: any) {
      setStatusModalContent({ title: 'Error', message: err.response?.data?.detail || 'Failed to request extension', type: 'error' });
      setShowStatusModal(true);
    } finally {
      setSubmittingExtension(false);
    }
  };



  const toggleTag = (tag: string) => {
    if (selectedTags.includes(tag)) {
      setSelectedTags(selectedTags.filter((t) => t !== tag));
    } else {
      setSelectedTags([...selectedTags, tag]);
    }
  };

  const getWorkerStatusDisplay = (worker: any, job: any) => {
    if (worker.status === 'cancelled') return { label: 'Cancelled', bgColor: '#F3F4F6', textColor: '#9CA3AF' };

    let shiftHasStarted = false;
    let minutesUntilShift = 999;

    if (job.shift_date && job.start_time) {
      const shiftDateTime = new Date(`${job.shift_date}T${job.start_time}`);
      const now = new Date();
      if (now >= shiftDateTime) {
        shiftHasStarted = true;
      }
      minutesUntilShift = (shiftDateTime.getTime() - now.getTime()) / (1000 * 60);
    }

    if (worker.status === 'cancelled') return { label: 'Cancelled', bgColor: '#F3F4F6', textColor: '#9CA3AF' };

    if (worker.status === 'started') return { label: 'Verified', bgColor: '#10B981', textColor: '#FFFFFF' };

    if (shiftHasStarted) {
      if (worker.status === 'accepted') return { label: 'No Show', bgColor: '#FEE2E2', textColor: '#D32F2F' };
    }

    if (worker.arrival_status === 'arrived') return { label: 'Arrived', bgColor: '#D1FAE5', textColor: '#059669' };

    // Instantly reflect missed checkpoints as cancelled before the cron job officially cancels them
    if (minutesUntilShift <= 90 && worker.t90_status === 'pending') {
      return { label: 'Cancelled', bgColor: '#F3F4F6', textColor: '#9CA3AF' };
    }
    if (minutesUntilShift <= 45 && worker.t45_status === 'pending') {
      return { label: 'Cancelled', bgColor: '#F3F4F6', textColor: '#9CA3AF' };
    }

    // If they are not cancelled, and T-45 or T-90 is confirmed (or they bypassed it), they are Enroute.
    if (worker.t45_status === 'confirmed' || worker.t90_status === 'confirmed') {
      return { label: 'Enroute', bgColor: '#D1FAE5', textColor: '#059669' };
    }

    // Default / raw status formatting
    if (worker.status === 'started') return { label: 'Started', bgColor: '#FEF3C7', textColor: '#D97706' };
    if (worker.status === 'completed') return { label: 'Completed', bgColor: '#DCFCE7', textColor: '#15803D' };
    return { label: worker.status.charAt(0).toUpperCase() + worker.status.slice(1), bgColor: '#F3E8FF', textColor: '#7E22CE' };
  };

  const handleLogout = () => {
    if (logout) logout();
    router.replace('/');
  };

  // Split jobs into categories based on approval status and date
  const todayStr = new Date().toISOString().split('T')[0];

  const pendingJobs = sortedJobsList.filter(job => job.approval_status === 'pending');
  const declinedJobs = sortedJobsList.filter(job => job.approval_status === 'declined' || job.approval_status === 'rejected');

  const approvedJobs = sortedJobsList.filter(job => job.approval_status !== 'pending' && job.approval_status !== 'declined' && job.approval_status !== 'rejected');
  const todayJobs = approvedJobs.filter(job => job.shift_date === todayStr);
  const upcomingJobs = approvedJobs.filter(job => job.shift_date > todayStr);
  const pastJobs = approvedJobs.filter(job => job.shift_date < todayStr);

  const renderSimpleRequestCard = (job: any) => (
    <View key={job.request_id} style={{ backgroundColor: '#FFFFFF', borderRadius: 20, padding: 18, marginBottom: 14, borderWidth: 1, borderColor: '#E5E7EB', borderLeftWidth: 4, borderLeftColor: '#D32F2F', borderRightWidth: 4, borderRightColor: '#0B5B31', shadowColor: '#000', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.04, shadowRadius: 6, elevation: 2 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 4 }}>
        <Text style={{ fontWeight: '700', color: '#1A1A1A', fontSize: 17, marginRight: 8 }}>{job.job_name}</Text>
        <TouchableOpacity
          onPress={() => {
            setStatusModalContent({ title: 'Job Description', message: job.job_description || job.description || 'No description available for this job.', type: 'success' });
            setShowStatusModal(true);
          }}
          style={{ marginRight: 8, padding: 2 }}
        >
          <Ionicons name="information-circle-outline" size={22} color="#6B7280" />
        </TouchableOpacity>
        <View style={{ flex: 1 }} />
        <View
          style={{
            paddingHorizontal: 12,
            paddingVertical: 5,
            borderRadius: 999,
            backgroundColor: job.request_status?.toLowerCase() === 'open' ? '#DCFCE7' : '#FEE2E2',
          }}
        >
          <Text style={{ fontSize: 11, fontWeight: '700', color: job.request_status?.toLowerCase() === 'open' ? '#15803D' : '#B91C1C', textTransform: 'capitalize' }}>
            {job.request_status || 'Open'}
          </Text>
        </View>
      </View>

      <Text style={{ color: '#666666', fontSize: 13, fontWeight: '500', marginBottom: 14 }}>{job.shift_date ? job.shift_date.split('-').reverse().join('-') : ''} • {job.start_time}</Text>

      <View style={{ backgroundColor: '#F7F8F9', borderRadius: 14, padding: 14, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', borderWidth: 1, borderColor: '#E5E7EB' }}>
        <View>
          <Text style={{ color: '#666666', fontSize: 10, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 2 }}>No. of SahYogi(s)</Text>
          <Text style={{ color: '#1A1A1A', fontWeight: '700', fontSize: 16 }}>{job.workers_needed} Needed</Text>
        </View>
        <View style={{ alignItems: 'flex-end' }}>
          <Text style={{ color: '#666666', fontSize: 10, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 2 }}> Total Compensation</Text>
          <Text style={{ color: '#1A1A1A', fontWeight: '700', fontSize: 16 }}>₹{job.base_compensation * job.hours_duration * job.workers_needed}</Text>
        </View>
      </View>

      {job.approval_status === 'declined' && job.decline_reason && (
        <View style={{ marginTop: 12, backgroundColor: '#FEF2F2', padding: 12, borderRadius: 8, borderWidth: 1, borderColor: '#FCA5A5' }}>
          <Text style={{ color: '#B91C1C', fontSize: 12, fontWeight: '700', marginBottom: 4 }}>Reason for Decline:</Text>
          <Text style={{ color: '#991B1B', fontSize: 14 }}>{job.decline_reason}</Text>
        </View>
      )}
    </View>
  );


  const renderJobCard = (job: any) => {
    const isExpanded = expandedJobId === job.request_id;
    const acceptedWorkers = job.accepted_workers || [];

    let shiftHasStarted = false;
    let isJobEnded = false;
    if (job.shift_date && job.start_time) {
      // Ensure the date is in YYYY-MM-DD format for reliable parsing
      const formattedDate = String(job.shift_date).split('-')[0].length !== 4
        ? String(job.shift_date).split('-').reverse().join('-')
        : job.shift_date;

      const shiftDateTime = new Date(`${formattedDate}T${job.start_time}`);

      if (shiftDateTime instanceof Date && !isNaN(shiftDateTime.getTime())) {
        if (new Date() >= shiftDateTime) {
          shiftHasStarted = true;
        }
        const hoursDuration = Number(job.hours_duration) || 0;
        const endDateTime = new Date(shiftDateTime.getTime() + hoursDuration * 60 * 60 * 1000);
        if (new Date() >= endDateTime) {
          isJobEnded = true;
        }
      }
    }

    return (
      <View
        key={job.request_id}
        style={{ backgroundColor: '#FFFFFF', borderRadius: 20, marginBottom: 14, borderWidth: 1, borderColor: '#E5E7EB', borderLeftWidth: 4, borderLeftColor: '#D32F2F', borderRightWidth: 4, borderRightColor: '#0B5B31', shadowColor: '#000', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.04, shadowRadius: 6, elevation: 2, overflow: 'hidden' }}
      >
        <TouchableOpacity
          onPress={() => toggleExpandJob(job.request_id)}
          style={{ padding: 18, backgroundColor: isExpanded ? '#FAFBFB' : '#FFFFFF', flexDirection: 'column' }}
          activeOpacity={0.8}
        >
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' }}>
            <View style={{ flex: 1, marginRight: 12 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 4 }}>
                <Text style={{ fontSize: 17, fontWeight: '700', color: '#1A1A1A', marginRight: 8 }}>{job.job_name}</Text>
                <TouchableOpacity
                  onPress={() => {
                    setStatusModalContent({ title: 'Job Description', message: job.job_description || job.description || 'No description available for this job.', type: 'success' });
                    setShowStatusModal(true);
                  }}
                  style={{ marginRight: 8, padding: 2 }}
                >
                  <Ionicons name="information-circle-outline" size={22} color="#6B7280" />
                </TouchableOpacity>
                <View style={{ flex: 1 }} />
                <View style={{ backgroundColor: job.request_status?.toLowerCase() === 'open' ? '#DCFCE7' : '#FEE2E2', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 }}>
                  <Text style={{ fontSize: 11, fontWeight: '700', color: job.request_status?.toLowerCase() === 'open' ? '#15803D' : '#B91C1C', textTransform: 'capitalize' }}>{job.request_status || 'Open'}</Text>
                </View>
              </View>

              <Text style={{ fontSize: 13, color: '#666666', fontWeight: '500', marginBottom: 8 }}>{job.shift_date ? job.shift_date.split('-').reverse().join('-') : ''} • {job.start_time}</Text>

              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                <Ionicons name="people-outline" size={16} color="#10472B" style={{ marginRight: 6 }} />
                <Text style={{ fontSize: 12, fontWeight: '700', color: '#10472B' }}>
                  {acceptedWorkers.length} {acceptedWorkers.length === 1 ? 'Worker Assigned' : 'Workers Assigned'}
                </Text>
              </View>
            </View>

            <View style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: '#F3F4F6', alignItems: 'center', justifyContent: 'center' }}>
              <Ionicons name={isExpanded ? 'chevron-up' : 'chevron-down'} size={20} color="#1A1A1A" />
            </View>
          </View>

          {/* Show replacement indicator if job is open and a worker was cancelled */}
          {job.request_status?.toLowerCase() === 'open' && acceptedWorkers.some((w: any) => w.status === 'cancelled') && !dismissedAlerts[job.request_id] && (
            <View style={{ marginTop: 14, backgroundColor: '#FFFBEB', padding: 14, borderRadius: 12, flexDirection: 'row', alignItems: 'flex-start', borderWidth: 1, borderColor: '#FEF3C7', borderLeftWidth: 4, borderLeftColor: '#F59E0B', shadowColor: '#000', shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.05, shadowRadius: 2, elevation: 1 }}>
              <Ionicons name="alert-circle" size={20} color="#D97706" style={{ marginRight: 10, marginTop: 2 }} />
              <View style={{ flex: 1, paddingRight: 10 }}>
                <Text style={{ fontSize: 13, fontWeight: '700', color: '#92400E', marginBottom: 4 }}>Replacement in progress</Text>
                <Text style={{ fontSize: 12, fontWeight: '500', color: '#B45309', lineHeight: 18 }}>A worker missed their check-in. We are automatically assigning a new replacement ASAP.</Text>
              </View>
              <TouchableOpacity onPress={() => setDismissedAlerts(prev => ({ ...prev, [job.request_id]: true }))} style={{ backgroundColor: '#FEF3C7', paddingHorizontal: 12, paddingVertical: 6, borderRadius: 16, marginTop: 2 }}>
                <Text style={{ color: '#D97706', fontWeight: '700', fontSize: 11 }}>Got it</Text>
              </TouchableOpacity>
            </View>
          )}
        </TouchableOpacity>

        {/* EXPANDED SECTION: ASSIGNED WORKERS & STATUS FOR THIS JOB */}
        {isExpanded && (
          <View style={{ padding: 18, paddingTop: 12, borderTopWidth: 1, borderTopColor: '#F3F4F6', backgroundColor: '#FFFFFF' }}>
            <Text style={{ fontSize: 11, fontWeight: '700', color: '#666666', textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 12 }}>
              Assigned SahYogi(s) & Check-in Status
            </Text>

            {acceptedWorkers.length === 0 ? (
              <Text style={{ color: '#9CA3AF', fontSize: 13, fontStyle: 'italic' }}>No SahYogi(s) assigned yet for this job.</Text>
            ) : (
              acceptedWorkers.map((worker: any) => {
                const statusInfo = getWorkerStatusDisplay(worker, job);

                // Calculate worker-specific job end time including accepted extensions
                let workerJobEnded = false;
                let showTracking = false;
                if (job.shift_date && job.start_time) {
                  const formattedDate = String(job.shift_date).split('-')[0].length !== 4
                    ? String(job.shift_date).split('-').reverse().join('-')
                    : job.shift_date;
                  const shiftDateTime = new Date(`${formattedDate}T${job.start_time}`);

                  if (shiftDateTime instanceof Date && !isNaN(shiftDateTime.getTime())) {
                    const baseHours = Number(job.hours_duration) || 0;
                    const extHours = worker.extension_status === 'accepted' ? (Number(worker.extension_hours) || 0) : 0;
                    const totalHours = baseHours + extHours;

                    const endDateTime = new Date(shiftDateTime.getTime() + totalHours * 60 * 60 * 1000);
                    const now = new Date();
                    if (now >= endDateTime) {
                      workerJobEnded = true;
                    }
                    
                    const trackingStartTime = new Date(shiftDateTime.getTime() - 15 * 60 * 1000);
                    if (
                      now >= trackingStartTime &&
                      now <= endDateTime &&
                      worker.status !== 'completed' &&
                      worker.status !== 'started' &&
                      statusInfo.label !== 'No Show' &&
                      statusInfo.label !== 'Cancelled' &&
                      statusInfo.label !== 'Verified'
                    ) {
                      showTracking = true;
                    }
                  }
                }

                return (
                  <View
                    key={worker.id}
                    style={{ backgroundColor: '#F7F8F9', borderRadius: 16, padding: 14, marginBottom: 12, borderWidth: 1, borderColor: '#E5E7EB' }}
                  >
                    {/* Worker Header */}
                    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                        <View style={{ width: 44, height: 44, borderRadius: 22, overflow: 'hidden', backgroundColor: '#E1EBE5', alignItems: 'center', justifyContent: 'center', marginRight: 12, borderWidth: 1, borderColor: '#C3D3CA' }}>
                          {worker.avatarUrl ? (
                            <Image source={{ uri: worker.avatarUrl }} style={{ width: '100%', height: '100%' }} />
                          ) : (
                            <Text style={{ color: '#10472B', fontWeight: '700', fontSize: 16 }}>{worker.name.charAt(0).toUpperCase()}</Text>
                          )}
                        </View>
                        <View>
                          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                            <Text style={{ fontWeight: '700', color: '#1A1A1A', fontSize: 15, marginRight: 6 }}>
                              {worker.name ? worker.name.split(' ').map((n: string) => n.charAt(0).toUpperCase() + n.slice(1).toLowerCase()).join(' ') : ''}
                            </Text>
                            {worker.mobile_number && (
                              <TouchableOpacity onPress={() => Linking.openURL(`tel:${worker.mobile_number}`)} style={{ backgroundColor: '#E1EBE5', padding: 4, borderRadius: 12, marginRight: 6 }}>
                                <Feather name="phone" size={12} color="#0B5B31" />
                              </TouchableOpacity>
                            )}
                            {showTracking && (
                              <TouchableOpacity onPress={() => router.push(`/store_manager/live_tracking?jobId=${job.request_id}&workerId=${worker.id}&workerName=${encodeURIComponent(worker.name || 'Worker')}` as any)} style={{ backgroundColor: '#E1EBE5', padding: 4, borderRadius: 12 }}>
                                <Feather name="navigation" size={12} color="#0B5B31" />
                              </TouchableOpacity>
                            )}
                          </View>
                          <Text style={{ color: '#666666', fontSize: 12, marginTop: 1 }}>{worker.role}</Text>
                        </View>
                      </View>

                      {/* Worker Status Badge */}
                      <View
                        style={{
                          paddingHorizontal: 10,
                          paddingVertical: 4,
                          borderRadius: 999,
                          backgroundColor: statusInfo.bgColor,
                        }}
                      >
                        <Text
                          style={{
                            fontSize: 11,
                            fontWeight: '700',
                            color: statusInfo.textColor,
                          }}
                        >
                          {statusInfo.label}
                        </Text>
                      </View>
                    </View>

                    {worker.extension_status === 'accepted' && (
                      <View style={{ backgroundColor: 'rgba(11, 91, 49, 0.05)', borderRadius: 12, padding: 12, marginBottom: 12, borderWidth: 1, borderColor: 'rgba(11, 91, 49, 0.2)', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                          <Feather name="clock" size={14} color="#0B5B31" style={{ marginRight: 6 }} />
                          <Text style={{ color: '#0B5B31', fontWeight: '700', fontSize: 12 }}>Ext. Accepted (+{worker.extension_hours}h)</Text>
                        </View>
                        <View style={{ alignItems: 'flex-end' }}>
                          <Text style={{ color: '#0B5B31', fontWeight: '800', fontSize: 14 }}>₹{Math.round((Number(job.hours_duration) || 0) * (Number(job.base_compensation) || 0) + (Number(worker.extension_hours) || 0) * (Number(job.base_compensation) || 0) * 1.1)}</Text>
                          <Text style={{ color: '#0B5B31', fontSize: 10, fontWeight: '600' }}>New Shift End: {(() => {
                            if (!job.shift_date || !job.start_time) return '';
                            const formattedDate = String(job.shift_date).split('-')[0].length !== 4 ? String(job.shift_date).split('-').reverse().join('-') : job.shift_date;
                            const shiftDateTime = new Date(`${formattedDate}T${job.start_time}`);
                            const totalHours = (Number(job.hours_duration) || 0) + (Number(worker.extension_hours) || 0);
                            const endDateTime = new Date(shiftDateTime.getTime() + totalHours * 60 * 60 * 1000);
                            return endDateTime.getHours().toString().padStart(2, '0') + ':' + endDateTime.getMinutes().toString().padStart(2, '0');
                          })()}</Text>
                        </View>
                      </View>
                    )}

                    {/* VERIFY OTP ACTION BUTTON */}
                    {worker.arrival_status === 'arrived' && worker.status === 'accepted' && !shiftHasStarted && (
                      <TouchableOpacity
                        onPress={() => handleOpenOtpModal(worker.id, worker.assignment_id)}
                        style={{ backgroundColor: '#10B981', borderRadius: 12, paddingVertical: 10, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', marginTop: 12 }}
                        activeOpacity={0.85}
                      >
                        <Feather name="key" size={14} color="#FFFFFF" style={{ marginRight: 6 }} />
                        <Text style={{ color: '#FFFFFF', fontWeight: '700', fontSize: 13 }}>Verify Start OTP</Text>
                      </TouchableOpacity>
                    )}

                    {/* RATE WORKER ACTION BUTTON (Primary Red Button) */}
                    {worker.status === 'started' && workerJobEnded && (
                      <View style={{ marginTop: 12 }}>
                        {worker.extension_status === 'pending' ? (
                          <View style={{ backgroundColor: '#FFFFFF', borderRadius: 12, padding: 12, marginBottom: 12, borderWidth: 1, borderColor: '#E5E7EB', borderLeftWidth: 4, borderLeftColor: '#D32F2F', borderRightWidth: 4, borderRightColor: '#0B5B31', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', shadowColor: '#000', shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.05, shadowRadius: 2, elevation: 1 }}>
                            <Text style={{ color: '#1A1A1A', fontWeight: '600', fontSize: 13 }}>Waiting for SahYogi to accept extension</Text>
                          </View>
                        ) : (
                          <>
                            {worker.extension_status === 'rejected' && (
                              <Text style={{ color: '#D32F2F', fontSize: 11, textAlign: 'center', marginBottom: 8, fontWeight: '600' }}>Extension Rejected by Worker</Text>
                            )}
                            <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                              {!worker.extension_status && (
                                <TouchableOpacity
                                  onPress={() => {
                                    setSelectedWorker(worker);
                                    setIsExtendModalOpen(true);
                                  }}
                                  style={{ width: 44, backgroundColor: '#F0FDF4', borderRadius: 12, alignItems: 'center', justifyContent: 'center', marginRight: 8, borderWidth: 1, borderColor: '#BBF7D0' }}
                                  activeOpacity={0.85}
                                >
                                  <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                                    <Feather name="clock" size={16} color="#0B5B31" />
                                    <Text style={{ color: '#0B5B31', fontWeight: '900', fontSize: 12, marginLeft: 2, marginTop: -6 }}>+</Text>
                                  </View>
                                </TouchableOpacity>
                              )}

                              <TouchableOpacity
                                onPress={() => handleOpenRating(worker)}
                                style={{ flex: 1, backgroundColor: '#D32F2F', borderRadius: 12, paddingVertical: 12, alignItems: 'center', justifyContent: 'center' }}
                                activeOpacity={0.85}
                              >
                                <Text style={{ color: '#FFFFFF', fontWeight: '800', fontSize: 12, letterSpacing: 0.5 }}>RATE & END SHIFT</Text>
                              </TouchableOpacity>
                            </View>
                          </>
                        )}
                      </View>
                    )}

                    {/* RATED STATUS SUMMARY */}
                    {worker.status === 'completed' && worker.rating && (
                      <View style={{ backgroundColor: '#F0FDF4', borderRadius: 10, padding: 10, marginTop: 10, borderWidth: 1, borderColor: '#DCFCE7', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                        <Text style={{ color: '#10472B', fontSize: 12, fontWeight: '700' }}>
                          {'★'.repeat(worker.rating.score)} {worker.rating.score}.0 Rated
                        </Text>
                        <Text style={{ color: '#15803D', fontSize: 11, fontWeight: '600' }}>Approved ✓</Text>
                      </View>
                    )}
                  </View>
                );
              })
            )}
          </View>
        )}
      </View>
    );
  };

  const isCloseToBottom = ({ layoutMeasurement, contentOffset, contentSize }: any) => {
    const paddingToBottom = 20;
    return layoutMeasurement.height + contentOffset.y >= contentSize.height - paddingToBottom;
  };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: '#F7F8F9' }}>
      {/* ==================== 1. TOP HEADER ==================== */}
      <View style={{ backgroundColor: '#FFFFFF', paddingTop: 16, paddingBottom: 24, paddingHorizontal: 20, shadowColor: '#000', shadowOffset: { width: 0, height: 8 }, shadowOpacity: 0.05, shadowRadius: 16, elevation: 8, zIndex: 10 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <TouchableOpacity
            onPress={() => router.push('/store_manager/profile')}
            style={{ width: 48, height: 48, borderRadius: 24, backgroundColor: '#F9F9F9', alignItems: 'center', justifyContent: 'center', borderWidth: 1.5, borderColor: '#E5E7EB', marginRight: 16 }}
            activeOpacity={0.8}
          >
            <Text style={{ color: '#0B5B31', fontSize: 20, fontWeight: '800' }}>
              {userProfile?.first_name ? userProfile.first_name.charAt(0).toUpperCase() : 'R'}
            </Text>
          </TouchableOpacity>
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 26, fontWeight: '800', color: '#3C3C3B', letterSpacing: -0.5 }}>
              Hi, {userProfile ? `${userProfile.first_name}` : 'Rajesh'}
            </Text>
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit={true}
              minimumFontScale={0.8}
              style={{ fontSize: 12, color: '#666666', fontWeight: '600', marginTop: 2 }}
            >
              {managerStoreName} •{' '}
              {(!userProfile?.role_name || userProfile.role_name === 'store_manager') ? (
                <>
                  <Text style={{ color: '#0B5B31' }}>Store</Text>{' '}
                  <Text style={{ color: '#D32F2F' }}>Manager</Text>
                </>
              ) : (
                userProfile.role_name.split('_').map((w: string) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ')
              )}
            </Text>
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            <NotificationBell style={{ marginRight: 8 }} />
            <Image
              source={require('../../assets/images/newlogo.png')}
              style={{ width: 75, height: 75, resizeMode: 'contain', marginLeft: 4 }}
            />
          </View>
        </View>

        {/* TEMPORARY LIVE TRACKING TEST BUTTON */}
        {/* <TouchableOpacity 
          onPress={() => router.push('/store_manager/live_tracking?jobId=TEST-JOB-123' as any)}
          style={{ backgroundColor: '#0B5B31', padding: 12, borderRadius: 8, marginTop: 15, alignItems: 'center' }}
        >
          <Text style={{ color: 'white', fontWeight: 'bold', fontSize: 16 }}>🎯 Test Live Tracking</Text>
        </TouchableOpacity> */}

        {/* Decorative Brand Line - Absolute Bottom */}
        <View style={{ position: 'absolute', bottom: 0, left: 0, right: 0, height: 8, flexDirection: 'row' }}>
          <View style={{ flex: 1, backgroundColor: '#0B5B31' }} />
          <View style={{ width: 0, height: 0, borderTopWidth: 8, borderTopColor: '#0B5B31', borderRightWidth: 8, borderRightColor: 'transparent', marginLeft: -1 }} />
          <View style={{ width: 4, height: 8, backgroundColor: 'transparent' }} />
          <View style={{ width: 0, height: 0, borderBottomWidth: 8, borderBottomColor: '#D32F2F', borderLeftWidth: 8, borderLeftColor: 'transparent', marginRight: -1 }} />
          <View style={{ flex: 1, backgroundColor: '#D32F2F' }} />
        </View>
      </View>

      {/* ==================== 2. MAIN SCROLLABLE BODY CONTENT ==================== */}
      <ScrollView
        style={{ flex: 1, paddingHorizontal: 20, paddingTop: 16 }}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: 100 }}
        onScroll={({ nativeEvent }) => {
          if (isCloseToBottom(nativeEvent)) {
            fetchRequests(true);
          }
        }}
        scrollEventThrottle={400}
      >

        {/* ==================== HOME TAB (JOBS IN PROCESS & EXPANDABLE ASSIGNED WORKERS) ==================== */}
        {activeTab === 'home' && (
          <View>
            {/* Section Title + Sort Filter Button */}
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
              <Text style={{ fontSize: 20, fontWeight: '700', color: '#1A1A1A', letterSpacing: -0.3 }}>Jobs in Process</Text>
              <View style={{ flexDirection: 'row' }}>
                <TouchableOpacity
                  onPress={() => fetchRequests(false)}
                  style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: '#E5E7EB', shadowColor: '#000', shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.05, shadowRadius: 3, elevation: 1, marginRight: 10 }}
                  activeOpacity={0.8}
                >
                  <Feather name="refresh-cw" size={16} color="#10472B" />
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() => setIsSortModalOpen(true)}
                  style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: '#E5E7EB', shadowColor: '#000', shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.05, shadowRadius: 3, elevation: 1 }}
                  activeOpacity={0.8}
                >
                  <Ionicons name="filter" size={18} color="#10472B" />
                </TouchableOpacity>
              </View>
            </View>

            {/* Today Accordion */}
            <TouchableOpacity
              onPress={() => toggleSection('today')}
              style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', backgroundColor: '#FFFFFF', padding: 16, borderRadius: 16, marginBottom: 12, borderWidth: 1, borderColor: '#E5E7EB', shadowColor: '#000', shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.05, shadowRadius: 3, elevation: 1 }}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                <Text style={{ fontSize: 16, fontWeight: '700', color: '#10472B' }}>Jobs Today</Text>
                <View style={{ backgroundColor: '#DCFCE7', paddingHorizontal: 8, paddingVertical: 2, borderRadius: 12, marginLeft: 12 }}>
                  <Text style={{ color: '#15803D', fontSize: 12, fontWeight: '700' }}>{counts.today}</Text>
                </View>
              </View>
              <Feather name={expandedSections.today ? 'chevron-up' : 'chevron-down'} size={20} color="#6B7280" />
            </TouchableOpacity>

            {expandedSections.today && (
              <View style={{ marginBottom: 16 }}>
                {todayJobs.length === 0 ? (
                  <View style={{ backgroundColor: '#FFFFFF', borderRadius: 16, padding: 16, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: '#E5E7EB' }}>
                    <Text style={{ color: '#6B7280', fontSize: 14 }}>No job scheduled for today</Text>
                  </View>
                ) : (
                  todayJobs.map(renderJobCard)
                )}
              </View>
            )}

            {/* Upcoming Accordion */}
            <TouchableOpacity
              onPress={() => toggleSection('upcoming')}
              style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', backgroundColor: '#FFFFFF', padding: 16, borderRadius: 16, marginBottom: 12, borderWidth: 1, borderColor: '#E5E7EB', shadowColor: '#000', shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.05, shadowRadius: 3, elevation: 1 }}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                <Text style={{ fontSize: 16, fontWeight: '700', color: '#10472B' }}>Upcoming Jobs</Text>
                <View style={{ backgroundColor: '#DBEAFE', paddingHorizontal: 8, paddingVertical: 2, borderRadius: 12, marginLeft: 12 }}>
                  <Text style={{ color: '#1D4ED8', fontSize: 12, fontWeight: '700' }}>{counts.upcoming}</Text>
                </View>
              </View>
              <Feather name={expandedSections.upcoming ? 'chevron-up' : 'chevron-down'} size={20} color="#6B7280" />
            </TouchableOpacity>

            {expandedSections.upcoming && (
              <View style={{ marginBottom: 16 }}>
                {upcomingJobs.length === 0 ? (
                  <View style={{ backgroundColor: '#FFFFFF', borderRadius: 16, padding: 16, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: '#E5E7EB' }}>
                    <Text style={{ color: '#6B7280', fontSize: 14 }}>No upcoming jobs</Text>
                  </View>
                ) : (
                  upcomingJobs.map(renderJobCard)
                )}
              </View>
            )}

            {/* Past Accordion */}
            <TouchableOpacity
              onPress={() => toggleSection('past')}
              style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', backgroundColor: '#FFFFFF', padding: 16, borderRadius: 16, marginBottom: 12, borderWidth: 1, borderColor: '#E5E7EB', shadowColor: '#000', shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.05, shadowRadius: 3, elevation: 1 }}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                <Text style={{ fontSize: 16, fontWeight: '700', color: '#10472B' }}>Past Jobs</Text>
                <View style={{ backgroundColor: '#F3F4F6', paddingHorizontal: 8, paddingVertical: 2, borderRadius: 12, marginLeft: 12 }}>
                  <Text style={{ color: '#4B5563', fontSize: 12, fontWeight: '700' }}>{counts.past}</Text>
                </View>
              </View>
              <Feather name={expandedSections.past ? 'chevron-up' : 'chevron-down'} size={20} color="#6B7280" />
            </TouchableOpacity>

            {expandedSections.past && (
              <View style={{ marginBottom: 16 }}>
                {pastJobs.length === 0 ? (
                  <View style={{ backgroundColor: '#FFFFFF', borderRadius: 16, padding: 16, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: '#E5E7EB' }}>
                    <Text style={{ color: '#6B7280', fontSize: 14 }}>No past jobs</Text>
                  </View>
                ) : (
                  pastJobs.map(renderJobCard)
                )}
              </View>
            )}



          </View>
        )}

        {/* ==================== REQUESTS TAB ==================== */}
        {activeTab === 'requests' && (
          <View>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
              <Text style={{ fontSize: 20, fontWeight: '700', color: '#1A1A1A', letterSpacing: -0.3 }}>My Requests</Text>
              {userProfile?.role_name !== 'supervisor' && (
                <TouchableOpacity
                  onPress={() => setIsRaiseModalOpen(true)}
                  style={{ backgroundColor: '#D32F2F', paddingHorizontal: 14, paddingVertical: 10, borderRadius: 14, flexDirection: 'row', alignItems: 'center' }}
                  activeOpacity={0.85}
                >
                  <Ionicons name="add-outline" size={18} color="#FFFFFF" style={{ marginRight: 4 }} />
                  <Text style={{ color: '#FFFFFF', fontWeight: '700', fontSize: 13 }}>New Request</Text>
                </TouchableOpacity>
              )}
            </View>

            {/* Pending Requests Accordion */}
            <TouchableOpacity
              onPress={() => toggleSection('pending')}
              style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', backgroundColor: '#FFFFFF', padding: 16, borderRadius: 16, marginBottom: 12, borderWidth: 1, borderColor: '#E5E7EB', shadowColor: '#000', shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.05, shadowRadius: 3, elevation: 1 }}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                <Text style={{ fontSize: 16, fontWeight: '700', color: '#10472B' }}>Pending Requests</Text>
                <View style={{ backgroundColor: '#FEF3C7', paddingHorizontal: 8, paddingVertical: 2, borderRadius: 12, marginLeft: 12 }}>
                  <Text style={{ color: '#D97706', fontSize: 12, fontWeight: '700' }}>{counts.pending}</Text>
                </View>
              </View>
              <Feather name={expandedSections.pending ? 'chevron-up' : 'chevron-down'} size={20} color="#6B7280" />
            </TouchableOpacity>

            {expandedSections.pending && (
              <View style={{ marginBottom: 16 }}>
                {pendingJobs.length === 0 ? (
                  <View style={{ backgroundColor: '#FFFFFF', borderRadius: 16, padding: 16, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: '#E5E7EB' }}>
                    <Text style={{ color: '#6B7280', fontSize: 14 }}>No pending requests</Text>
                  </View>
                ) : (
                  pendingJobs.map(renderSimpleRequestCard)
                )}
              </View>
            )}

            {/* Approved Requests Accordion */}
            <TouchableOpacity
              onPress={() => toggleSection('req_approved')}
              style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', backgroundColor: '#FFFFFF', padding: 16, borderRadius: 16, marginBottom: 12, borderWidth: 1, borderColor: '#E5E7EB', shadowColor: '#000', shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.05, shadowRadius: 3, elevation: 1 }}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                <Text style={{ fontSize: 16, fontWeight: '700', color: '#10472B' }}>Approved Requests</Text>
                <View style={{ backgroundColor: '#DCFCE7', paddingHorizontal: 8, paddingVertical: 2, borderRadius: 12, marginLeft: 12 }}>
                  <Text style={{ color: '#15803D', fontSize: 12, fontWeight: '700' }}>{counts.approved}</Text>
                </View>
              </View>
              <Feather name={expandedSections.req_approved ? 'chevron-up' : 'chevron-down'} size={20} color="#6B7280" />
            </TouchableOpacity>

            {expandedSections.req_approved && (
              <View style={{ marginBottom: 16 }}>
                {approvedJobs.length === 0 ? (
                  <View style={{ backgroundColor: '#FFFFFF', borderRadius: 16, padding: 16, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: '#E5E7EB' }}>
                    <Text style={{ color: '#6B7280', fontSize: 14 }}>No approved requests</Text>
                  </View>
                ) : (
                  approvedJobs.map(renderSimpleRequestCard)
                )}
              </View>
            )}

            {/* Declined Requests Accordion */}
            <TouchableOpacity
              onPress={() => toggleSection('declined')}
              style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', backgroundColor: '#FFFFFF', padding: 16, borderRadius: 16, marginBottom: 12, borderWidth: 1, borderColor: '#E5E7EB', shadowColor: '#000', shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.05, shadowRadius: 3, elevation: 1 }}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                <Text style={{ fontSize: 16, fontWeight: '700', color: '#10472B' }}>Declined Requests</Text>
                <View style={{ backgroundColor: '#FEE2E2', paddingHorizontal: 8, paddingVertical: 2, borderRadius: 12, marginLeft: 12 }}>
                  <Text style={{ color: '#DC2626', fontSize: 12, fontWeight: '700' }}>{counts.declined}</Text>
                </View>
              </View>
              <Feather name={expandedSections.declined ? 'chevron-up' : 'chevron-down'} size={20} color="#6B7280" />
            </TouchableOpacity>

            {expandedSections.declined && (
              <View style={{ marginBottom: 16 }}>
                {declinedJobs.length === 0 ? (
                  <View style={{ backgroundColor: '#FFFFFF', borderRadius: 16, padding: 16, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: '#E5E7EB' }}>
                    <Text style={{ color: '#6B7280', fontSize: 14 }}>No declined requests</Text>
                  </View>
                ) : (
                  declinedJobs.map(renderSimpleRequestCard)
                )}
              </View>
            )}
          </View>
        )}

        {/* ==================== PROFILE TAB (Clean Profile Without Stats Grid & Activity) ==================== */}
        {activeTab === 'profile' && (
          <View style={{ paddingBottom: 20 }}>
            {/* Profile Avatar Card */}
            <View style={{ backgroundColor: '#FFFFFF', borderRadius: 28, padding: 24, alignItems: 'center', borderWidth: 1, borderColor: '#E5E7EB', shadowColor: '#000', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.04, shadowRadius: 6, elevation: 2, marginBottom: 20 }}>
              <View style={{ width: 88, height: 88, borderRadius: 44, backgroundColor: '#E1EBE5', alignItems: 'center', justifyContent: 'center', borderWidth: 4, borderColor: '#F2F6F4', marginBottom: 14 }}>
                <Text style={{ color: '#10472B', fontSize: 32, fontWeight: '700' }}>RK</Text>
              </View>

              <Text style={{ fontSize: 22, fontWeight: '700', color: '#1A1A1A', marginBottom: 2, letterSpacing: -0.3 }}>{userProfile ? (userProfile.first_name + ' ' + userProfile.last_name).toUpperCase() : 'RAJESH KUMAR'}</Text>
              <Text style={{ color: '#666666', fontSize: 13, fontWeight: '500', marginBottom: 12 }}>{userProfile?.role_name ? userProfile.role_name.split('_').map((w: string) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ') : 'Store Manager'} • {managerStoreName}</Text>

              {/* Rating Badge */}
              {/* <View style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: '#FEF3C7', paddingHorizontal: 14, paddingVertical: 6, borderRadius: 999, borderWidth: 1, borderColor: '#FDE68A' }}>
                <Text style={{ color: '#F59E0B', marginRight: 6, fontSize: 14 }}>⭐⭐⭐⭐⭐</Text>
                <Text style={{ color: '#B45309', fontWeight: '700', fontSize: 13 }}>5.0</Text>
              </View> */}
              <Text style={{ color: '#9CA3AF', fontSize: 11, marginTop: 6 }}>Rated by SahYogi(s) & Operations</Text>
            </View>

            {/* Settings Options */}
            <View style={{ backgroundColor: '#FFFFFF', borderRadius: 24, padding: 16, borderWidth: 1, borderColor: '#E5E7EB', shadowColor: '#000', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.04, shadowRadius: 6, elevation: 2, marginBottom: 20 }}>
              <TouchableOpacity style={{ paddingVertical: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderBottomWidth: 1, borderBottomColor: '#F3F4F6' }}>
                <Text style={{ color: '#1A1A1A', fontWeight: '600', fontSize: 14 }}>Store Settings & Locations</Text>
                <Ionicons name="chevron-forward" size={18} color="#9CA3AF" />
              </TouchableOpacity>

              <TouchableOpacity style={{ paddingVertical: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderBottomWidth: 1, borderBottomColor: '#F3F4F6' }}>
                <Text style={{ color: '#1A1A1A', fontWeight: '600', fontSize: 14 }}>SahYogi Escalations</Text>
                <Ionicons name="chevron-forward" size={18} color="#9CA3AF" />
              </TouchableOpacity>

              <TouchableOpacity style={{ paddingVertical: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                <Text style={{ color: '#1A1A1A', fontWeight: '600', fontSize: 14 }}>Help & Support</Text>
                <Ionicons name="chevron-forward" size={18} color="#9CA3AF" />
              </TouchableOpacity>
            </View>

            {/* Logout Button */}
            <TouchableOpacity
              onPress={handleLogout}
              style={{ backgroundColor: '#FEF2F2', borderRadius: 24, paddingVertical: 16, alignItems: 'center', borderWidth: 1, borderColor: '#FEE2F2', flexDirection: 'row', justifyContent: 'center', marginBottom: 40 }}
              activeOpacity={0.85}
            >
              <Text style={{ color: '#D32F2F', fontWeight: '700', fontSize: 16 }}>Logout</Text>
            </TouchableOpacity>
          </View>
        )}

        {loadingMore && (
          <View style={{ paddingVertical: 20, alignItems: 'center', flexDirection: 'row', justifyContent: 'center', marginBottom: 20 }}>
            <ActivityIndicator size="small" color="#10472B" />
            <Text style={{ marginLeft: 10, color: '#10472B', fontWeight: '600' }}>Loading more...</Text>
          </View>
        )}
      </ScrollView>

      {/* ==================== 3. FIXED BOTTOM NAVIGATION BAR ==================== */}
      <View
        style={{
          position: 'absolute',
          bottom: 0,
          left: 0,
          right: 0,
          backgroundColor: '#FFFFFF',
          flexDirection: 'row',
          justifyContent: 'space-around',
          paddingVertical: 12,
          paddingTop: 16,
          paddingBottom: Platform.OS === 'ios' ? Math.max(24, insets.bottom) : Math.max(12, insets.bottom),
          elevation: 10,
          shadowColor: '#000',
          shadowOffset: { width: 0, height: -3 },
          shadowOpacity: 0.08,
          shadowRadius: 6,
          zIndex: 999,
        }}
      >
        {/* Decorative Brand Line - Absolute Top */}
        <View style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 8, flexDirection: 'row' }}>
          <View style={{ flex: 1, backgroundColor: '#0B5B31' }} />
          <View style={{ width: 0, height: 0, borderTopWidth: 8, borderTopColor: '#0B5B31', borderRightWidth: 8, borderRightColor: 'transparent', marginLeft: -1 }} />
          <View style={{ width: 4, height: 8, backgroundColor: 'transparent' }} />
          <View style={{ width: 0, height: 0, borderBottomWidth: 8, borderBottomColor: '#D32F2F', borderLeftWidth: 8, borderLeftColor: 'transparent', marginRight: -1 }} />
          <View style={{ flex: 1, backgroundColor: '#D32F2F' }} />
        </View>

        <TouchableOpacity onPress={() => setActiveTab('home')} style={{ alignItems: 'center', flex: 1 }} activeOpacity={0.7}>
          <Ionicons
            name={activeTab === 'home' ? 'home' : 'home-outline'}
            size={22}
            color={activeTab === 'home' ? '#D32F2F' : '#9CA3AF'}
          />
          <Text style={{ fontSize: 11, marginTop: 4, fontWeight: '600', color: activeTab === 'home' ? '#D32F2F' : '#9CA3AF' }}>
            Home
          </Text>
        </TouchableOpacity>

        <TouchableOpacity onPress={() => setActiveTab('requests')} style={{ alignItems: 'center', flex: 1 }} activeOpacity={0.7}>
          <Ionicons
            name={activeTab === 'requests' ? 'clipboard' : 'clipboard-outline'}
            size={22}
            color={activeTab === 'requests' ? '#D32F2F' : '#9CA3AF'}
          />
          <Text style={{ fontSize: 11, marginTop: 4, fontWeight: '600', color: activeTab === 'requests' ? '#D32F2F' : '#9CA3AF' }}>
            Requests
          </Text>
        </TouchableOpacity>

        {/* <TouchableOpacity onPress={() => { }} style={{ alignItems: 'center', flex: 1 }} activeOpacity={0.7}>
          <Ionicons
            name="bar-chart-outline"
            size={22}
            color="#9CA3AF"
          />
          <Text style={{ fontSize: 11, marginTop: 4, fontWeight: '600', color: '#9CA3AF' }}>
            Insights
          </Text>
        </TouchableOpacity> */}
      </View>

      {/* ==================== OTP VERIFICATION MODAL ==================== */}
      <Modal visible={isOtpModalOpen} transparent animationType="fade">
        <View style={{ flex: 1, backgroundColor: 'rgba(0, 0, 0, 0.5)', justifyContent: 'center', alignItems: 'center', padding: 20 }}>
          <View style={{ backgroundColor: '#FFFFFF', borderRadius: 24, padding: 24, width: '100%', maxWidth: 400 }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
              <Text style={{ fontSize: 20, fontWeight: '700', color: '#1A1A1A' }}>Verify Start OTP</Text>
              <TouchableOpacity onPress={() => setIsOtpModalOpen(false)}>
                <Ionicons name="close-circle-outline" size={28} color="#9CA3AF" />
              </TouchableOpacity>
            </View>
            <Text style={{ color: '#666666', fontSize: 14, marginBottom: 20 }}>
              Ask the SahYogi for their 4-digit start OTP to officially begin their shift.
            </Text>

            <TextInput
              style={{ backgroundColor: '#F3F4F6', borderRadius: 12, padding: 16, fontSize: 24, fontWeight: '700', textAlign: 'center', letterSpacing: 8, marginBottom: 24 }}
              keyboardType="number-pad"
              maxLength={4}
              placeholder="0000"
              value={otpInput}
              onChangeText={setOtpInput}
            />

            <TouchableOpacity
              onPress={handleVerifyOtp}
              disabled={verifyingOtp || otpInput.length !== 4}
              style={{ backgroundColor: (verifyingOtp || otpInput.length !== 4) ? '#9CA3AF' : '#10B981', paddingVertical: 14, borderRadius: 12, alignItems: 'center' }}
            >
              <Text style={{ color: '#FFFFFF', fontWeight: '700', fontSize: 16 }}>
                {verifyingOtp ? 'Verifying...' : 'Verify & Start Job'}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* ==================== WORKER RATING MODAL ==================== */}
      <Modal visible={isRatingModalOpen} transparent animationType="slide">
        <View style={{ flex: 1, backgroundColor: 'rgba(0, 0, 0, 0.5)', justifyContent: 'flex-end' }}>
          <View style={{ backgroundColor: '#FFFFFF', borderTopLeftRadius: 32, borderTopRightRadius: 32, padding: 24 }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
              <Text style={{ fontSize: 20, fontWeight: '700', color: '#1A1A1A' }}>Rate SahYogi Performance</Text>
              <TouchableOpacity onPress={() => setIsRatingModalOpen(false)}>
                <Ionicons name="close-circle-outline" size={28} color="#9CA3AF" />
              </TouchableOpacity>
            </View>

            {selectedWorker && (
              <View style={{ backgroundColor: '#F7F8F9', borderRadius: 16, padding: 14, marginBottom: 20, flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: '#E5E7EB' }}>
                <View style={{ width: 48, height: 48, borderRadius: 24, overflow: 'hidden', backgroundColor: '#E1EBE5', alignItems: 'center', justifyContent: 'center', marginRight: 12 }}>
                  {selectedWorker.avatarUrl ? (
                    <Image source={{ uri: selectedWorker.avatarUrl }} style={{ width: '100%', height: '100%' }} />
                  ) : (
                    <Text style={{ color: '#10472B', fontWeight: '700', fontSize: 18 }}>{selectedWorker.name.charAt(0)}</Text>
                  )}
                </View>
                <View>
                  <Text style={{ fontWeight: '700', color: '#1A1A1A', fontSize: 16 }}>{selectedWorker.name}</Text>
                  <Text style={{ color: '#666666', fontSize: 12 }}>{selectedWorker.role}</Text>
                </View>
              </View>
            )}

            <Text style={{ fontSize: 11, fontWeight: '700', color: '#666666', textTransform: 'uppercase', letterSpacing: 0.5, textAlign: 'center', marginBottom: 8 }}>
              Tap stars to rate performance
            </Text>
            <View style={{ flexDirection: 'row', justifyContent: 'center', alignItems: 'center', marginBottom: 8 }}>
              {[1, 2, 3, 4, 5].map((star) => (
                <TouchableOpacity key={star} onPress={() => setRatingScore(star)} style={{ paddingHorizontal: 6, paddingVertical: 4 }}>
                  <Ionicons
                    name={star <= ratingScore ? 'star' : 'star-outline'}
                    size={36}
                    color={star <= ratingScore ? '#FFD700' : '#D1D5DB'}
                  />
                </TouchableOpacity>
              ))}
            </View>
            <Text style={{ textAlign: 'center', fontSize: 14, fontWeight: '700', color: '#D32F2F', marginBottom: 20 }}>
              {ratingScore === 5
                ? '★ 5.0 - Outstanding Effort!'
                : ratingScore === 4
                  ? '★ 4.0 - Very Good Work'
                  : ratingScore === 3
                    ? '★ 3.0 - Good Effort'
                    : '★ Needs Improvement'}
            </Text>

            <Text style={{ fontSize: 11, fontWeight: '700', color: '#666666', textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 8 }}>Strengths & Highlights</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginBottom: 20 }}>
              {['On-Time Arrival', 'High Efficiency', 'Great Attitude', 'Followed Instructions', 'Kept Store Clean'].map(
                (tag) => {
                  const isSelected = selectedTags.includes(tag);
                  return (
                    <TouchableOpacity
                      key={tag}
                      onPress={() => toggleTag(tag)}
                      style={{
                        marginRight: 8,
                        marginBottom: 8,
                        paddingHorizontal: 12,
                        paddingVertical: 8,
                        borderRadius: 12,
                        borderWidth: 1,
                        backgroundColor: isSelected ? '#FEF2F2' : '#F7F8F9',
                        borderColor: isSelected ? '#D32F2F' : '#E5E7EB',
                      }}
                    >
                      <Text style={{ fontSize: 12, fontWeight: '600', color: isSelected ? '#D32F2F' : '#666666' }}>
                        {isSelected ? '✓ ' : ''}
                        {tag}
                      </Text>
                    </TouchableOpacity>
                  );
                }
              )}
            </View>

            <Text style={{ fontSize: 11, fontWeight: '700', color: '#666666', textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 8 }}>Manager Feedback (Optional)</Text>
            <TextInput
              placeholder="Add optional notes about the worker's shift..."
              placeholderTextColor="#9CA3AF"
              value={feedbackText}
              onChangeText={setFeedbackText}
              multiline
              numberOfLines={3}
              style={{ backgroundColor: '#F7F8F9', borderWidth: 1, borderColor: '#E5E7EB', borderRadius: 14, padding: 12, fontSize: 14, color: '#1A1A1A', marginBottom: 24, minHeight: 70 }}
            />

            <TouchableOpacity
              onPress={handleSubmitRating}
              disabled={submittingRating}
              style={{ backgroundColor: submittingRating ? '#9CA3AF' : '#D32F2F', borderRadius: 14, paddingVertical: 16, alignItems: 'center' }}
              activeOpacity={0.85}
            >
              <Text style={{ color: '#FFFFFF', fontWeight: '700', fontSize: 16 }}>
                {submittingRating ? 'Submitting...' : 'Submit Rating & Approve Shift'}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      <RaiseRequestModal
        visible={isRaiseModalOpen}
        onClose={() => setIsRaiseModalOpen(false)}
        onSuccess={fetchRequests}
        managerStoreName={managerStoreName}
      />

      {/* ==================== SORTING MODAL ==================== */}
      <Modal visible={isSortModalOpen} transparent animationType="slide">
        <View style={{ flex: 1, backgroundColor: 'rgba(0, 0, 0, 0.5)', justifyContent: 'flex-end' }}>
          <View style={{ backgroundColor: '#FFFFFF', borderTopLeftRadius: 32, borderTopRightRadius: 32, padding: 24 }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
              <Text style={{ fontSize: 20, fontWeight: '700', color: '#1A1A1A' }}>Sort Jobs By</Text>
              <TouchableOpacity onPress={() => setIsSortModalOpen(false)}>
                <Ionicons name="close-circle-outline" size={28} color="#9CA3AF" />
              </TouchableOpacity>
            </View>

            <TouchableOpacity
              onPress={() => { setSortOption('date_desc'); setIsSortModalOpen(false); }}
              style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: '#F3F4F6' }}
            >
              <Text style={{ fontSize: 16, color: sortOption === 'date_desc' ? '#D32F2F' : '#1A1A1A', fontWeight: sortOption === 'date_desc' ? '700' : '500' }}>Date (Newest First)</Text>
              {sortOption === 'date_desc' && <Ionicons name="checkmark" size={20} color="#D32F2F" />}
            </TouchableOpacity>

            <TouchableOpacity
              onPress={() => { setSortOption('date_asc'); setIsSortModalOpen(false); }}
              style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: '#F3F4F6' }}
            >
              <Text style={{ fontSize: 16, color: sortOption === 'date_asc' ? '#D32F2F' : '#1A1A1A', fontWeight: sortOption === 'date_asc' ? '700' : '500' }}>Date (Oldest First)</Text>
              {sortOption === 'date_asc' && <Ionicons name="checkmark" size={20} color="#D32F2F" />}
            </TouchableOpacity>

            <TouchableOpacity
              onPress={() => { setSortOption('open_first'); setIsSortModalOpen(false); }}
              style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: '#F3F4F6' }}
            >
              <Text style={{ fontSize: 16, color: sortOption === 'open_first' ? '#D32F2F' : '#1A1A1A', fontWeight: sortOption === 'open_first' ? '700' : '500' }}>Status (Open First)</Text>
              {sortOption === 'open_first' && <Ionicons name="checkmark" size={20} color="#D32F2F" />}
            </TouchableOpacity>

            <TouchableOpacity
              onPress={() => { setSortOption('closed_first'); setIsSortModalOpen(false); }}
              style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 14 }}
            >
              <Text style={{ fontSize: 16, color: sortOption === 'closed_first' ? '#D32F2F' : '#1A1A1A', fontWeight: sortOption === 'closed_first' ? '700' : '500' }}>Status (Closed First)</Text>
              {sortOption === 'closed_first' && <Ionicons name="checkmark" size={20} color="#D32F2F" />}
            </TouchableOpacity>

          </View>
        </View>
      </Modal>

      <Modal visible={showStatusModal} animationType="fade" transparent={true}>
        <TouchableOpacity style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'center', alignItems: 'center' }} activeOpacity={1} onPress={() => setShowStatusModal(false)}>
          <View style={{ backgroundColor: '#FFFFFF', borderRadius: 16, padding: 24, paddingLeft: 32, paddingRight: 32, width: '80%', alignItems: 'center', overflow: 'hidden' }} onStartShouldSetResponder={() => true}>
            {/* Left Red Bar */}
            <View style={{ position: 'absolute', bottom: -20, left: 0, width: 10, height: '60%', backgroundColor: '#D32F2F', zIndex: 10, transform: [{ skewY: '45deg' }] }} />

            {/* Right Green Bar */}
            <View style={{ position: 'absolute', top: -20, right: 0, width: 10, height: '60%', backgroundColor: '#0B5B31', zIndex: 10, transform: [{ skewY: '45deg' }] }} />

            <View style={{ width: 48, height: 48, borderRadius: 24, backgroundColor: statusModalContent.type === 'success' ? '#DCFCE7' : '#FEF2F2', alignItems: 'center', justifyContent: 'center', marginBottom: 16 }}>
              <Ionicons name={statusModalContent.type === 'success' ? "checkmark-circle" : "close-circle"} size={28} color={statusModalContent.type === 'success' ? "#15803D" : "#D32F2F"} />
            </View>
            <Text style={{ fontSize: 18, fontWeight: '700', color: '#111827', marginBottom: 12 }}>{statusModalContent.title}</Text>
            <Text style={{ fontSize: 15, color: '#4B5563', textAlign: 'center', lineHeight: 22, marginBottom: 24 }}>
              {statusModalContent.message}
            </Text>
            <TouchableOpacity onPress={() => setShowStatusModal(false)} style={{ backgroundColor: '#F3F4F6', paddingVertical: 12, paddingHorizontal: 24, borderRadius: 8, width: '100%', alignItems: 'center' }}>
              <Text style={{ color: '#4B5563', fontWeight: '600', fontSize: 15 }}>Close</Text>
            </TouchableOpacity>
          </View>
        </TouchableOpacity>
      </Modal>

      {/* EXTEND SHIFT MODAL */}
      <Modal visible={isExtendModalOpen} animationType="slide" transparent={true}>
        <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'flex-end' }}>
          <View style={{ backgroundColor: '#FFFFFF', borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 24, minHeight: '40%' }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
              <Text style={{ fontSize: 20, fontWeight: '700', color: '#1A1A1A' }}>Extend Shift</Text>
              <TouchableOpacity onPress={() => setIsExtendModalOpen(false)}>
                <Feather name="x" size={24} color="#9CA3AF" />
              </TouchableOpacity>
            </View>

            <Text style={{ fontSize: 15, color: '#4B5563', marginBottom: 16 }}>Select the number of hours you would like to extend the shift for {selectedWorker?.name}:</Text>

            <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 24 }}>
              {[1, 2, 3].map((hours) => (
                <TouchableOpacity
                  key={hours}
                  onPress={() => setExtendHours(hours)}
                  style={{
                    flex: 1,
                    marginHorizontal: 4,
                    paddingVertical: 14,
                    borderRadius: 12,
                    borderWidth: 2,
                    borderColor: extendHours === hours ? '#0B5B31' : '#E5E7EB',
                    backgroundColor: extendHours === hours ? '#F0FDF4' : '#FFFFFF',
                    alignItems: 'center'
                  }}
                >
                  <Text style={{ fontSize: 18, fontWeight: '700', color: extendHours === hours ? '#0B5B31' : '#4B5563' }}>+{hours} hr</Text>
                </TouchableOpacity>
              ))}
            </View>

            <Text style={{ fontSize: 13, color: '#6B7280', textAlign: 'center', marginBottom: 24 }}>
              An extension request will be sent to the SahYogi. Extended hours will be compensated at base rate + 10%.
            </Text>

            <TouchableOpacity
              onPress={handleExtendJob}
              disabled={submittingExtension}
              style={{ backgroundColor: '#D32F2F', paddingVertical: 16, borderRadius: 12, alignItems: 'center', opacity: submittingExtension ? 0.7 : 1 }}
            >
              {submittingExtension ? (
                <ActivityIndicator color="#FFFFFF" />
              ) : (
                <Text style={{ color: '#FFFFFF', fontSize: 16, fontWeight: '700' }}>Send Extension Request</Text>
              )}
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

    </SafeAreaView>
  );
}
