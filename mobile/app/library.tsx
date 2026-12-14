import React, { useEffect, useState, useCallback, useMemo } from 'react';
import * as Location from 'expo-location';
import { View, Text, Platform, StatusBar, ScrollView, TouchableOpacity, ActivityIndicator, Image, Modal, BackHandler, Pressable, Linking, Alert } from 'react-native';
import { useRouter, useLocalSearchParams, useFocusEffect } from 'expo-router';
import { Feather, MaterialCommunityIcons } from '@expo/vector-icons';
import { apiClient } from '../src/api/client';
import { Button } from '../src/components/Button';
import { useSafeAreaInsets, SafeAreaView } from 'react-native-safe-area-context';
import ViewShot from 'react-native-view-shot';
import * as Sharing from 'expo-sharing';
import { Watermark } from '../src/components/Watermark';
import StatusModal from '../src/components/StatusModal';
import { NotificationBell } from '../src/components/NotificationBell';
import { LocationTrackingService, TrackingStatus } from '../src/services/LocationTrackingService';

interface CategoryOption {
  category_id: string;
  name: string;
  domain_id?: string;
  domain_name?: string;
}

interface Module {
  id: string;
  title: string;
  category_id?: string;
  category_name: string;
  duration_text: string;
  video_url: string;
  podcast_url: string;
  overview_text: string;
  key_module_topics: string[];
  order_index: number;
  status: string;
  highest_quiz_score: number;
  completed_at?: string;
}

export default function LibraryScreen() {
  const router = useRouter();
  const { justCompleted } = useLocalSearchParams();
  const insets = useSafeAreaInsets();

  const [modules, setModules] = useState<Module[]>([]);
  const [userProfile, setUserProfile] = useState<{ first_name: string, last_name: string } | null>(null);
  const [userCategories, setUserCategories] = useState<CategoryOption[]>([]);
  const [workerDomain, setWorkerDomain] = useState<{ domain_id: string; name: string } | null>(null);
  const [certifiedCategoryIds, setCertifiedCategoryIds] = useState<string[]>([]);
  const [selectedCategoryFilter, setSelectedCategoryFilter] = useState<string>('all');
  const [selectedCertCategory, setSelectedCertCategory] = useState<CategoryOption | null>(null);
  const [availableJobsCategoryFilter, setAvailableJobsCategoryFilter] = useState<string>('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [activeTab, setActiveTab] = useState<'modules' | 'certificate' | 'jobs'>('modules');
  const [showCongrats, setShowCongrats] = useState(false);
  const [statusModal, setStatusModal] = useState({
    visible: false,
    title: '',
    message: '',
    isError: false
  });

  const [trackingStatus, setTrackingStatus] = useState<TrackingStatus>('NOT_REQUIRED');
  const [showLocationConsentModal, setShowLocationConsentModal] = useState(false);
  const [pendingAcceptJobId, setPendingAcceptJobId] = useState<string | null>(null);

  useEffect(() => {
    const unsubscribe = LocationTrackingService.subscribeTrackingStatus((status) => {
      setTrackingStatus(status);
    });
    return unsubscribe;
  }, []);

  const certificateRef = React.useRef<any>(null);

  const shareCertificate = async () => {
    try {
      if (certificateRef.current && certificateRef.current.capture) {
        const uri = await certificateRef.current.capture();
        const isAvailable = await Sharing.isAvailableAsync();

        if (isAvailable) {
          await Sharing.shareAsync(uri, {
            UTI: 'public.png',
            mimeType: 'image/png',
            dialogTitle: 'Save or Share Certificate'
          });
        } else {
          showToast('Sharing is not available on this device');
        }
      }
    } catch (error) {
      console.error('Failed to capture certificate', error);
      showToast('Failed to prepare certificate image');
    }
  };

  const [jobsTab, setJobsTab] = useState<'available' | 'accepted'>('available');

  const [availableJobs, setAvailableJobs] = useState<any[]>([]);
  const [availableOffset, setAvailableOffset] = useState(0);
  const [hasMoreAvailable, setHasMoreAvailable] = useState(true);
  const [loadingMoreAvailable, setLoadingMoreAvailable] = useState(false);

  const [acceptedToday, setAcceptedToday] = useState<any[]>([]);
  const [todayOffset, setTodayOffset] = useState(0);
  const [hasMoreToday, setHasMoreToday] = useState(true);
  const [loadingToday, setLoadingToday] = useState(false);

  const [acceptedUpcoming, setAcceptedUpcoming] = useState<any[]>([]);
  const [upcomingOffset, setUpcomingOffset] = useState(0);
  const [hasMoreUpcoming, setHasMoreUpcoming] = useState(true);
  const [loadingUpcoming, setLoadingUpcoming] = useState(false);

  const [acceptedPast, setAcceptedPast] = useState<any[]>([]);
  const [pastOffset, setPastOffset] = useState(0);
  const [hasMorePast, setHasMorePast] = useState(true);
  const [loadingPast, setLoadingPast] = useState(false);

  const [jobsLoading, setJobsLoading] = useState(false);
  const [acceptingJobId, setAcceptingJobId] = useState<string | null>(null);

  const [expandedSections, setExpandedSections] = useState({
    today: true,
    upcoming: false,
    past: false
  });

  const toggleSection = (section: 'today' | 'upcoming' | 'past') => {
    setExpandedSections(prev => ({
      ...prev,
      [section]: !prev[section]
    }));
  };

  const handleAcceptJob = async (request_id: string) => {
    // 1. Check if user already consented and has location permissions
    const hasConsent = await LocationTrackingService.hasLocationConsent();
    const permissions = await LocationTrackingService.checkPermissions();

    if (hasConsent && permissions.foreground) {
      // User has already given consent and foreground permission: proceed directly
      await executeJobAcceptance(request_id);
    } else {
      // Step 1: Explain why & obtain consent via Prominent Location Disclosure Modal
      setPendingAcceptJobId(request_id);
      await LocationTrackingService.setTrackingStatus('ELIGIBLE', request_id);
      setShowLocationConsentModal(true);
    }
  };

  const handleConsentAgreeAndContinue = async () => {
    const jobIdToAccept = pendingAcceptJobId;
    setShowLocationConsentModal(false);

    // Save consent and update tracking status to USER_CONSENTED
    await LocationTrackingService.saveLocationConsent();
    await LocationTrackingService.setTrackingStatus('USER_CONSENTED', jobIdToAccept || undefined);

    // Trigger Android Foreground Location Permission prompt ("While using the app")
    const fgGranted = await LocationTrackingService.requestForegroundPermission();

    if (!fgGranted) {
      Alert.alert(
        "Location Access Needed",
        "Location access is required so the assigned manager can view your live journey to the store. Please allow location access to continue.",
        [{ text: "OK" }]
      );
      setPendingAcceptJobId(null);
      return;
    }

    // Permission granted - update tracking status to PERMISSION_GRANTED
    await LocationTrackingService.setTrackingStatus('PERMISSION_GRANTED', jobIdToAccept || undefined);
    if (jobIdToAccept) {
      await executeJobAcceptance(jobIdToAccept);
    }
    setPendingAcceptJobId(null);
  };

  const handleConsentNotNow = () => {
    setShowLocationConsentModal(false);
    setPendingAcceptJobId(null);
    showToast("Location consent is required to share your live ETA during shifts.");
  };

  const executeJobAcceptance = async (request_id: string) => {
    setAcceptingJobId(request_id);
    try {
      await apiClient.post(`/jobs/accept/${request_id}`);
      showToast('Job accepted successfully!');
      fetchJobs();
    } catch (err: any) {
      showToast(err.response?.data?.detail || 'Failed to accept job');
    } finally {
      setAcceptingJobId(null);
    }
  };

  const [respondingExtensionId, setRespondingExtensionId] = useState<string | null>(null);

  const handleRespondExtension = async (assignment_id: string, status: 'accepted' | 'rejected') => {
    setRespondingExtensionId(assignment_id);
    const job = [...acceptedToday, ...acceptedUpcoming, ...acceptedPast].find(j => j.job_assignment_id === assignment_id);
    try {
      await apiClient.post(`/jobs/worker/jobs/assignment/${assignment_id}/respond-extension`, { status });

      if (status === 'accepted' && job) {
        const baseAmount = job.base_compensation * job.hours_duration;
        const extAmount = job.extension_hours * job.base_compensation * 1.1;
        const totalAmount = Math.round(baseAmount + extAmount);

        const formattedDate = String(job.shift_date).split('-')[0].length !== 4 ? String(job.shift_date).split('-').reverse().join('-') : job.shift_date;
        const shiftDateTime = new Date(`${formattedDate}T${job.start_time}`);
        const totalHours = job.hours_duration + job.extension_hours;
        const endDateTime = new Date(shiftDateTime.getTime() + totalHours * 60 * 60 * 1000);
        const endTimeStr = endDateTime.getHours().toString().padStart(2, '0') + ':' + endDateTime.getMinutes().toString().padStart(2, '0');

        Alert.alert(
          "Extension Accepted! 🎉",
          `You have successfully extended your shift by ${job.extension_hours} hour(s).\n\nNew Shift End: ${endTimeStr}\nNew Total Payout: ₹${totalAmount}`,
          [{ text: "Awesome!", style: "default" }]
        );
      } else {
        showToast(`Extension ${status} successfully!`);
      }
      fetchJobs();
    } catch (err: any) {
      showToast(err.response?.data?.detail || `Failed to ${status} extension`);
    } finally {
      setRespondingExtensionId(null);
    }
  };

  const [cancellingJobId, setCancellingJobId] = useState<string | null>(null);

  const handleCancelJob = async (request_id: string) => {
    setCancellingJobId(request_id);
    try {
      await apiClient.delete(`/jobs/cancel/${request_id}`);
      showToast('Job cancelled successfully!');
      fetchJobs();
    } catch (err: any) {
      showToast(err.response?.data?.detail || 'Failed to cancel job');
    } finally {
      setCancellingJobId(null);
    }
  };

  const [checkingInId, setCheckingInId] = useState<string | null>(null);

  const handleCheckIn = async (request_id: string, step: 't90' | 't45' | 'arrival') => {
    setCheckingInId(`${request_id}-${step}`);
    try {
      await apiClient.post(`/jobs/confirm/${request_id}`, { step });
      showToast(`Checked in for ${step === 'arrival' ? 'Arrival' : step === 't45' ? '45 mins' : '90 mins'}!`);
      if (step === 'arrival') {
        await handleStartOtp(request_id);
      }
      fetchJobs();
    } catch (err: any) {
      showToast(err.response?.data?.detail || 'Failed to check in');
    } finally {
      setCheckingInId(null);
    }
  };

  const [generatingOtpId, setGeneratingOtpId] = useState<string | null>(null);
  const [startOtps, setStartOtps] = useState<Record<string, string>>({});

  const handleStartOtp = async (request_id: string) => {
    setGeneratingOtpId(request_id);
    try {
      const res = await apiClient.post(`/jobs/accept/${request_id}/start-otp`);
      if (res.data && res.data.otp_code) {
        setStartOtps(prev => ({ ...prev, [request_id]: res.data.otp_code }));
        showToast('Start OTP generated successfully! Show this to store manager.');
      }
    } catch (err: any) {
      showToast(err.response?.data?.detail || 'Failed to generate OTP');
    } finally {
      setGeneratingOtpId(null);
    }
  };

  const getStepState = (status: string, shift_date: string, start_time: string, step: 't90' | 't45' | 'arrival') => {
    if (status === 'confirmed' || status === 'arrived') return 'confirmed';

    // shift_date is YYYY-MM-DD
    // start_time is HH:MM:SS
    const shiftDateTime = new Date(`${shift_date}T${start_time}`);
    const now = new Date();

    // Difference in minutes
    const diffMs = shiftDateTime.getTime() - now.getTime();
    const diffMins = Math.floor(diffMs / 60000);

    if (step === 't90') {
      if (diffMins > 100) return 'locked';
      if (diffMins <= 100 && diffMins > 90) return 'active';
      return 'missed';
    }
    if (step === 't45') {
      if (diffMins > 55) return 'locked';
      if (diffMins <= 55 && diffMins > 45) return 'active';
      return 'missed';
    }
    if (step === 'arrival') {
      if (diffMins > 10) return 'locked';
      if (diffMins <= 10 && diffMins >= 0) return 'active'; // Give them 10 mins prior to arrive
      return 'missed';
    }
    return 'locked';
  };

  const isCurrentlyRunning = (shift_date: string, start_time: string, hours_duration: number) => {
    const shiftDateTime = new Date(`${shift_date}T${start_time}`);
    const endDateTime = new Date(shiftDateTime.getTime() + hours_duration * 60 * 60 * 1000);
    const now = new Date();
    return now <= endDateTime;
  };

  const isBeforeStart = (shift_date: string, start_time: string) => {
    const shiftDateTime = new Date(`${shift_date}T${start_time}`);
    const now = new Date();
    return now <= shiftDateTime;
  };

  const canCancelJob = (shift_date: string, start_time: string) => {
    const shiftDateTime = new Date(`${shift_date}T${start_time}`);
    const now = new Date();
    const diffMs = shiftDateTime.getTime() - now.getTime();
    return diffMs > 90 * 60 * 1000;
  };

  const showToast = (msg: string, explicitIsError: boolean = false) => {
    let title = 'Success';
    let errorFlag = explicitIsError;

    const lowerMsg = msg.toLowerCase();
    if (lowerMsg.includes('failed') || lowerMsg.includes('not available') || lowerMsg.includes('error')) {
      title = 'Action Failed';
      errorFlag = true;
    } else if (lowerMsg.includes('unlock')) {
      title = 'Access Locked';
      errorFlag = true;
    }

    setStatusModal({
      visible: true,
      title,
      message: msg,
      isError: errorFlag
    });
  };

  const fetchData = useCallback(async () => {
    try {
      const [modulesRes, profileRes, prefsRes] = await Promise.all([
        apiClient.get('/content/modules'),
        apiClient.get('/auth/me').catch(() => ({ data: null })),
        apiClient.get('/preferences/my').catch(() => ({ data: { selected_category_ids: [], certified_category_ids: [] } }))
      ]);
      const mods: Module[] = modulesRes.data || [];
      setModules(mods);
      if (profileRes?.data) setUserProfile(profileRes.data);

      if (prefsRes?.data) {
        const prefData = prefsRes.data;
        const certIds: string[] = prefData.certified_category_ids || [];
        setCertifiedCategoryIds(certIds);
        if (prefData.domain) setWorkerDomain(prefData.domain);

        let cats: CategoryOption[] = prefData.categories || [];
        // If no categories in response, infer from modules list
        if (cats.length === 0 && mods.length > 0) {
          const seen = new Set<string>();
          const inferred: CategoryOption[] = [];
          mods.forEach((m: Module) => {
            const cName = m.category_name || 'General';
            const cId = m.category_id || cName;
            if (!seen.has(cId)) {
              seen.add(cId);
              inferred.push({ category_id: cId, name: cName });
            }
          });
          cats = inferred;
        }
        setUserCategories(cats);

        if (cats.length > 0) {
          const firstCertified = cats.find(c => certIds.includes(c.category_id));
          setSelectedCertCategory(firstCertified || cats[0]);
        }
      }
    } catch (err: any) {
      console.error('Failed to fetch modules:', err);
      setError('Failed to load content modules.');
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      fetchData();

      const onBackPress = () => {
        BackHandler.exitApp();
        return true;
      };

      const subscription = BackHandler.addEventListener('hardwareBackPress', onBackPress);

      return () => subscription.remove();
    }, [fetchData])
  );

  useEffect(() => {
    // Show full prominent location consent immediately on login if not yet granted
    const checkConsentOnLogin = async () => {
      const hasConsent = await LocationTrackingService.hasLocationConsent();
      const permissions = await LocationTrackingService.checkPermissions();
      if (!hasConsent || !permissions.foreground) {
        setShowLocationConsentModal(true);
      }
    };
    checkConsentOnLogin();

    fetchData();
  }, [fetchData]);
  // Icon mapping for categories
  const getCategoryIcon = (categoryName?: string): keyof typeof MaterialCommunityIcons.glyphMap => {
    const lower = (categoryName || '').toLowerCase();
    if (lower.includes('electric')) return 'lightning-bolt';
    if (lower.includes('plumb')) return 'water';
    if (lower.includes('hvac') || lower.includes('ac')) return 'weather-windy';
    if (lower.includes('carpent')) return 'hammer';
    if (lower.includes('mechanic')) return 'wrench';
    if (lower.includes('retail') || lower.includes('cashier')) return 'barcode-scan';
    if (lower.includes('warehouse') || lower.includes('loader')) return 'warehouse';
    if (lower.includes('hospitality') || lower.includes('f&b')) return 'silverware-fork-knife';
    if (lower.includes('logistic') || lower.includes('deliver')) return 'bike-fast';
    if (lower.includes('phlebotom') || lower.includes('medic')) return 'needle';
    return 'briefcase-outline';
  };

  const handleStartLesson = (module: Module) => {
    router.push({ pathname: '/studio', params: { id: module.id, moduleData: JSON.stringify(module) } });
  };

  const completedCount = modules.filter(m => m.status === 'quiz_passed').length;
  const totalCount = modules.length;
  const completionPercent = totalCount > 0 ? Math.round((completedCount / totalCount) * 100) : 0;
  const isAllCompleted = totalCount > 0 && completedCount === totalCount;
  const hasCertifiedAccess = certifiedCategoryIds.length > 0 || isAllCompleted;

  // Category progress calculation helper
  const getCategoryProgress = useCallback((cat: CategoryOption) => {
    const catModules = modules.filter(m => {
      if (m.category_id && cat.category_id && m.category_id === cat.category_id) return true;
      if (m.category_name && cat.name && m.category_name.toLowerCase() === cat.name.toLowerCase()) return true;
      return false;
    });
    const total = catModules.length;
    const passed = catModules.filter(m => m.status === 'quiz_passed').length;
    const percent = total > 0 ? Math.round((passed / total) * 100) : 0;
    const isCertified = (total > 0 && passed === total) || certifiedCategoryIds.includes(cat.category_id);
    return { total, passed, percent, isCertified, modules: catModules };
  }, [modules, certifiedCategoryIds]);

  const fetchAvailableJobs = async (loadMore = false) => {
    if (loadMore && (!hasMoreAvailable || loadingMoreAvailable)) return;
    try {
      if (loadMore) setLoadingMoreAvailable(true);
      else { setJobsLoading(true); setAvailableOffset(0); }

      const currentOffset = loadMore ? availableOffset + 20 : 0;
      const res = await apiClient.get(`/jobs/available?limit=20&offset=${currentOffset}`);
      const newJobs = res.data.jobs || [];
      setHasMoreAvailable(newJobs.length === 20);

      if (loadMore) {
        setAvailableJobs(prev => [...prev, ...newJobs]);
        setAvailableOffset(currentOffset);
      } else {
        setAvailableJobs(newJobs);
        setAvailableOffset(0);
      }
    } catch (err) {
      console.error(err);
    } finally {
      if (loadMore) setLoadingMoreAvailable(false);
      else setJobsLoading(false);
    }
  };

  const fetchAcceptedCategory = async (category: 'today' | 'upcoming' | 'past', loadMore = false) => {
    let currentOffset = 0;
    let hasMore = true;
    let loadingMore = false;
    if (category === 'today') { hasMore = hasMoreToday; loadingMore = loadingToday; currentOffset = loadMore ? todayOffset + 20 : 0; }
    if (category === 'upcoming') { hasMore = hasMoreUpcoming; loadingMore = loadingUpcoming; currentOffset = loadMore ? upcomingOffset + 20 : 0; }
    if (category === 'past') { hasMore = hasMorePast; loadingMore = loadingPast; currentOffset = loadMore ? pastOffset + 20 : 0; }

    if (loadMore && (!hasMore || loadingMore)) return;

    try {
      if (loadMore) {
        if (category === 'today') setLoadingToday(true);
        if (category === 'upcoming') setLoadingUpcoming(true);
        if (category === 'past') setLoadingPast(true);
      } else {
        setJobsLoading(true);
      }

      const res = await apiClient.get(`/jobs/accepted?time_filter=${category}&limit=20&offset=${currentOffset}`);
      const newJobs = res.data.jobs || [];
      const isFull = newJobs.length === 20;

      if (category === 'today') {
        setHasMoreToday(isFull);
        setAcceptedToday(prev => loadMore ? [...prev, ...newJobs] : newJobs);
        setTodayOffset(currentOffset);
      } else if (category === 'upcoming') {
        setHasMoreUpcoming(isFull);
        setAcceptedUpcoming(prev => loadMore ? [...prev, ...newJobs] : newJobs);
        setUpcomingOffset(currentOffset);
      } else if (category === 'past') {
        setHasMorePast(isFull);
        setAcceptedPast(prev => loadMore ? [...prev, ...newJobs] : newJobs);
        setPastOffset(currentOffset);
      }
    } catch (err) {
      console.error(err);
    } finally {
      setJobsLoading(false);
      setLoadingToday(false);
      setLoadingUpcoming(false);
      setLoadingPast(false);
    }
  };

  const fetchJobs = () => {
    if (jobsTab === 'available') {
      fetchAvailableJobs();
    } else {
      setJobsLoading(true);
      Promise.all([
        fetchAcceptedCategory('today'),
        fetchAcceptedCategory('upcoming'),
        fetchAcceptedCategory('past')
      ]).finally(() => setJobsLoading(false));
    }
  };

  useEffect(() => {
    if (activeTab === 'jobs' && hasCertifiedAccess) {
      fetchJobs();
    }
  }, [activeTab, hasCertifiedAccess, jobsTab]);

  useEffect(() => {
    if (justCompleted === 'true' && isAllCompleted) {
      setShowCongrats(true);
    }
  }, [justCompleted, isAllCompleted]);

  // Location Tracking Effect
  useEffect(() => {
    // Find the first job that is 'accepted' and within the tracking window
    const activeJob = acceptedToday.find((job: any) => {
      // ONLY track when they are commuting. Stop immediately when OTP is verified (status becomes 'started').
      if (job.assignment_status !== 'accepted') return false;

      let isWithinTrackingWindow = false;

      if (job.shift_date && job.start_time) {
        const formattedDate = String(job.shift_date).split('-')[0].length !== 4 ? String(job.shift_date).split('-').reverse().join('-') : job.shift_date;
        const shiftDateTime = new Date(`${formattedDate}T${job.start_time}`);

        // Tracking starts 15 minutes before the shift
        const trackingStartDateTime = new Date(shiftDateTime.getTime() - 15 * 60 * 1000);

        const now = new Date();

        // Allow tracking while the worker is en-route up to shift duration or 3 hours after start time
        // Tracking immediately halts as soon as the store manager verifies OTP (status becomes 'started' or arrival_status 'arrived')
        const shiftDurationHours = Number(job.hours_duration) || 2;
        const expirationDateTime = new Date(shiftDateTime.getTime() + Math.max(shiftDurationHours, 3) * 60 * 60 * 1000);

        if (now >= trackingStartDateTime && now <= expirationDateTime && job.arrival_status !== 'arrived') {
          isWithinTrackingWindow = true;
        }
      }
      return isWithinTrackingWindow;
    });

    if (activeJob) {
      LocationTrackingService.startTracking(activeJob.request_id);
    } else {
      const arrivedJob = acceptedToday.find((job: any) => job.arrival_status === 'arrived');
      if (arrivedJob) {
        LocationTrackingService.stopTracking('ARRIVED');
      } else {
        const hasAcceptedFutureJobs = acceptedToday.some((job: any) => job.assignment_status === 'accepted') || acceptedUpcoming.length > 0;
        if (hasAcceptedFutureJobs) {
          LocationTrackingService.setTrackingStatus('ELIGIBLE');
        } else {
          const completedJob = acceptedToday.find((job: any) => job.assignment_status === 'completed');
          if (completedJob) {
            LocationTrackingService.stopTracking('COMPLETED');
          } else {
            LocationTrackingService.stopTracking('NOT_REQUIRED');
          }
        }
      }
    }
  }, [acceptedToday, acceptedUpcoming]);

  // Poll to detect 15-min tracking window entrance and OTP verification status changes
  useEffect(() => {
    // If worker has any accepted job today, check periodically so:
    // 1) Tracking starts right as the 15-min window arrives even if user stays on the screen
    // 2) Tracking stops as soon as the store manager verifies OTP (status becomes 'started')
    const hasTodayAcceptedJobs = acceptedToday.some((job: any) => job.assignment_status === 'accepted');
    if (!hasTodayAcceptedJobs) return;

    const pollInterval = setInterval(() => {
      fetchAcceptedCategory('today');
    }, 20000); // Check every 20 seconds

    return () => clearInterval(pollInterval);
  }, [acceptedToday]);

  const totalAcceptedCount = acceptedToday.length + acceptedUpcoming.length + acceptedPast.length;

  const renderAcceptedJobCard = (job: any) => {
    return (
      <View key={job.request_id} className="bg-cream rounded-3xl p-5 mb-5 shadow-sm border border-sage/10">
        <View className="flex-row justify-between items-start mb-4">
          <View className="flex-1 pr-4">
            <View className="flex-row items-center flex-wrap gap-1.5 mb-2">
              <View className="bg-moss/10 self-start px-3 py-1.5 rounded-full flex-row items-center border border-moss/20">
                <Feather name="briefcase" size={12} color="#0B5B31" style={{ marginRight: 6 }} />
                <Text className="text-moss text-[10px] font-bold tracking-wider uppercase">{job.store_name}</Text>
              </View>
              {trackingStatus === 'TRACKING_ACTIVE' && (
                <View className="bg-emerald-100 self-start px-2.5 py-1.5 rounded-full flex-row items-center border border-emerald-300">
                  <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: '#059669', marginRight: 5 }} />
                  <Text style={{ color: '#065F46', fontSize: 10, fontWeight: '700' }}>Live Tracking Active</Text>
                </View>
              )}
            </View>
            <View className="flex-row items-center mb-1.5 flex-wrap">
              <Text className="font-bold text-charcoal text-xl leading-tight mr-1">{job.job_name}</Text>
              <TouchableOpacity onPress={() => setStatusModal({ visible: true, title: 'Job Description', message: job.job_description || job.description || 'No description available for this job.', isError: false })} style={{ padding: 4 }}>
                <Feather name="info" size={20} color="#6B7280" />
              </TouchableOpacity>
              <View className="flex-1" />
              {job.contact_number && (
                <TouchableOpacity onPress={() => Linking.openURL(`tel:${job.contact_number}`)} className="bg-moss/10 p-1.5 rounded-full ml-1">
                  <Feather name="phone" size={14} color="#0B5B31" />
                </TouchableOpacity>
              )}
            </View>
            <View className="flex-row items-start">
              <Feather name="map-pin" size={12} color="#6B7280" style={{ marginTop: 2, marginRight: 4 }} />
              <Text className="text-muted text-xs flex-1 leading-relaxed">{job.address}{job.city ? `, ${job.city}` : ''}</Text>
            </View>
          </View>
          {(() => {
            const baseAmount = job.base_compensation * job.hours_duration;
            const extAmount = job.extension_status === 'accepted' ? (job.extension_hours * job.base_compensation * 1.1) : 0;
            const totalAmount = (baseAmount + extAmount).toFixed(0);
            const totalHours = job.hours_duration + (job.extension_status === 'accepted' ? job.extension_hours : 0);

            return (
              <View className="bg-clay px-3 py-2.5 rounded-2xl items-center min-w-[75px] shadow-sm">
                <Text className="text-white font-bold text-xl">₹{totalAmount}</Text>
                <Text className="text-white text-[9px] font-bold uppercase tracking-wider mt-0.5">{totalHours} {totalHours == 1 ? "Hour" : "Hours"}</Text>
              </View>
            );
          })()}
        </View>

        <View className="flex-row bg-sand rounded-2xl p-3.5 mb-2 border border-sage/10 justify-around shadow-sm">
          <View className="items-center">
            <Text className="text-sage text-[9px] uppercase font-bold tracking-widest mb-1.5">Date</Text>
            <View className="flex-row items-center">
              <Feather name="calendar" size={12} color="#666666" style={{ marginRight: 5 }} />
              <Text className="text-slate font-semibold text-xs">{job.shift_date ? job.shift_date.split('-').reverse().join('-') : ''}</Text>
            </View>
          </View>
          <View className="w-[1px] bg-sage/20 h-full" />
          <View className="items-center">
            <Text className="text-sage text-[9px] uppercase font-bold tracking-widest mb-1.5">Time</Text>
            <View className="flex-row items-center">
              <Feather name="clock" size={12} color="#666666" style={{ marginRight: 5 }} />
              <Text className="text-slate font-semibold text-xs">{job.start_time.substring(0, 5)}</Text>
            </View>
          </View>
          <View className="w-[1px] bg-sage/20 h-full" />
          <View className="items-center">
            <Text className="text-sage text-[9px] uppercase font-bold tracking-widest mb-1.5">Status</Text>
            <View className="flex-row items-center">
              {(() => {
                let statusText = job.assignment_status.toUpperCase();
                let iconName = "check-circle";
                let textColor = "text-moss";
                let iconColor = "#10B981";

                if (job.assignment_status === 'accepted' && !isBeforeStart(job.shift_date, job.start_time)) {
                  statusText = "NO SHOW";
                  iconName = "x-circle";
                  textColor = "text-clay";
                  iconColor = "#D32F2F";
                } else if (job.assignment_status === 'started') {
                  iconName = "play-circle";
                  textColor = "text-blue-600";
                  iconColor = "#0B5B31";
                } else if (job.assignment_status === 'cancelled') {
                  iconName = "x-circle";
                  textColor = "text-muted";
                  iconColor = "#6B7280";
                }

                return (
                  <>
                    <Feather name={iconName as any} size={12} color={iconColor} style={{ marginRight: 5 }} />
                    <Text className={`${textColor} font-bold text-xs uppercase`}>{statusText}</Text>
                  </>
                );
              })()}
            </View>
          </View>
        </View>

        {job.extension_status === 'accepted' && (
          <View className="bg-moss/10 px-3 py-2 rounded-xl mb-3 border border-moss/20 flex-row justify-center items-center">
            <Feather name="clock" size={12} color="#15803D" style={{ marginRight: 6 }} />
            <Text className="text-green-700 text-[10px] font-bold tracking-wide uppercase">Extension Accepted (+{job.extension_hours}hr)</Text>
          </View>
        )}

        {job.assignment_status === 'accepted' && job.arrival_status !== 'arrived' && (() => {
          const t90State = getStepState(job.t90_status, job.shift_date, job.start_time, 't90');
          const t45State = getStepState(job.t45_status, job.shift_date, job.start_time, 't45');
          const arrivalState = getStepState(job.arrival_status, job.shift_date, job.start_time, 'arrival');
          return (
            <View className="mb-3 border border-sage/10 rounded-2xl bg-cream p-3">
              <Text className="text-sage text-[10px] font-bold uppercase tracking-wider mb-2">Check-in Process</Text>
              <View className="flex-row justify-between items-start">

                {/* T-90 */}
                <View className="items-center w-[30%]">
                  <View className={`w-7 h-7 rounded-full items-center justify-center mb-1 ${t90State === 'confirmed' ? 'bg-moss/10' : t90State === 'missed' ? 'bg-clay/10' : 'bg-sage/10'}`}>
                    <Feather name={t90State === 'confirmed' ? 'check' : t90State === 'missed' ? 'x' : 'clock'} size={14} color={t90State === 'confirmed' ? '#10B981' : t90State === 'missed' ? '#D32F2F' : '#9CA3AF'} />
                  </View>
                  <Text className="text-[9px] font-bold text-slate text-center">{t90State === 'missed' ? 'Missed' : '90m Before'}</Text>
                  {t90State === 'active' && (
                    <TouchableOpacity
                      onPress={() => handleCheckIn(job.request_id, 't90')}
                      disabled={checkingInId !== null}
                      className="bg-moss px-2 py-1.5 rounded mt-1.5 w-full items-center"
                    >
                      {checkingInId === `${job.request_id}-t90` ? (
                        <ActivityIndicator size="small" color="#FFFFFF" />
                      ) : (
                        <Text className="text-[8px] text-white font-bold uppercase">Confirm</Text>
                      )}
                    </TouchableOpacity>
                  )}
                </View>

                <View className={`h-[2px] flex-1 mt-3 mx-1 ${t90State === 'confirmed' ? 'bg-moss/50' : 'bg-sage/20'}`} />

                {/* T-45 */}
                <View className="items-center w-[30%]">
                  <View className={`w-7 h-7 rounded-full items-center justify-center mb-1 ${t45State === 'confirmed' ? 'bg-moss/10' : t45State === 'missed' ? 'bg-clay/10' : 'bg-sage/10'}`}>
                    <Feather name={t45State === 'confirmed' ? 'check' : t45State === 'missed' ? 'x' : 'navigation'} size={14} color={t45State === 'confirmed' ? '#10B981' : t45State === 'missed' ? '#D32F2F' : '#9CA3AF'} />
                  </View>
                  <Text className="text-[9px] font-bold text-slate text-center">{t45State === 'missed' ? 'Missed' : '45m Before'}</Text>
                  {t90State !== 'locked' && t45State === 'active' && (
                    <TouchableOpacity
                      onPress={() => handleCheckIn(job.request_id, 't45')}
                      disabled={checkingInId !== null}
                      className="bg-moss px-2 py-1.5 rounded mt-1.5 w-full items-center"
                    >
                      {checkingInId === `${job.request_id}-t45` ? (
                        <ActivityIndicator size="small" color="#FFFFFF" />
                      ) : (
                        <Text className="text-[8px] text-white font-bold uppercase">En Route</Text>
                      )}
                    </TouchableOpacity>
                  )}
                </View>

                <View className={`h-[2px] flex-1 mt-3 mx-1 ${t45State === 'confirmed' ? 'bg-moss/50' : 'bg-sage/20'}`} />

                {/* Arrival */}
                <View className="items-center w-[30%]">
                  <View className={`w-7 h-7 rounded-full items-center justify-center mb-1 ${arrivalState === 'confirmed' ? 'bg-moss/10' : arrivalState === 'missed' ? 'bg-clay/10' : 'bg-sage/10'}`}>
                    <Feather name={arrivalState === 'confirmed' ? 'check' : arrivalState === 'missed' ? 'x' : 'map-pin'} size={14} color={arrivalState === 'confirmed' ? '#10B981' : arrivalState === 'missed' ? '#D32F2F' : '#9CA3AF'} />
                  </View>
                  <Text className="text-[9px] font-bold text-slate text-center">{arrivalState === 'missed' ? 'Missed' : 'On Arrival'}</Text>
                  {t45State !== 'locked' && arrivalState === 'active' && (
                    <TouchableOpacity
                      onPress={() => handleCheckIn(job.request_id, 'arrival')}
                      disabled={checkingInId !== null}
                      className="bg-moss px-2 py-1.5 rounded mt-1.5 w-full items-center"
                    >
                      {checkingInId === `${job.request_id}-arrival` ? (
                        <ActivityIndicator size="small" color="#FFFFFF" />
                      ) : (
                        <Text className="text-[8px] text-white font-bold uppercase">Arrived</Text>
                      )}
                    </TouchableOpacity>
                  )}
                </View>

              </View>
            </View>
          );
        })()}

        {job.arrival_status === 'arrived' && job.assignment_status === 'accepted' && isBeforeStart(job.shift_date, job.start_time) && (
          <View className="mt-3 bg-white border border-gray-200 border-l-4 border-l-[#D32F2F] border-r-4 border-r-[#0B5B31] p-4 rounded-xl items-center shadow-sm">
            {startOtps[job.request_id] ? (
              <View className="items-center">
                <Text className="text-muted text-xs mb-1">Your Start OTP</Text>
                <Text className="text-2xl font-black text-green-700 tracking-widest">{startOtps[job.request_id]}</Text>
                <Text className="text-muted text-[10px] mt-1 text-center">Show this code to the store manager to start your shift.</Text>
              </View>
            ) : (
              <TouchableOpacity
                onPress={() => handleStartOtp(job.request_id)}
                disabled={generatingOtpId === job.request_id}
                className="bg-moss w-full py-3 rounded-lg items-center flex-row justify-center"
              >
                {generatingOtpId === job.request_id ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <>
                    <Feather name="key" size={16} color="#FFFFFF" style={{ marginRight: 6 }} />
                    <Text className="text-white font-bold">Start Job (Get OTP)</Text>
                  </>
                )}
              </TouchableOpacity>
            )}
          </View>
        )}

        {job.arrival_status === 'arrived' && job.assignment_status === 'started' && (() => {
          let isJobEnded = false;
          if (job.shift_date && job.start_time) {
            const formattedDate = String(job.shift_date).split('-')[0].length !== 4 ? String(job.shift_date).split('-').reverse().join('-') : job.shift_date;
            const shiftDateTime = new Date(`${formattedDate}T${job.start_time}`);
            const totalHours = (Number(job.hours_duration) || 0) + (job.extension_status === 'accepted' ? (Number(job.extension_hours) || 0) : 0);
            const endDateTime = new Date(shiftDateTime.getTime() + totalHours * 60 * 60 * 1000);
            if (new Date() >= endDateTime) {
              isJobEnded = true;
            }
          }

          if (job.extension_status === 'accepted') {
            const baseAmount = (Number(job.base_compensation) || 0) * (Number(job.hours_duration) || 0);
            const extAmount = (Number(job.extension_hours) || 0) * (Number(job.base_compensation) || 0) * 1.1;
            const totalAmount = (baseAmount + extAmount).toFixed(0);

            let formattedEndTime = "";
            if (job.shift_date && job.start_time) {
              const formattedDate = String(job.shift_date).split('-')[0].length !== 4 ? String(job.shift_date).split('-').reverse().join('-') : job.shift_date;
              const shiftDateTime = new Date(`${formattedDate}T${job.start_time}`);
              const totalHours = (Number(job.hours_duration) || 0) + (Number(job.extension_hours) || 0);
              const endDateTime = new Date(shiftDateTime.getTime() + totalHours * 60 * 60 * 1000);
              formattedEndTime = endDateTime.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
            }

            return (
              <View className="mt-3 bg-white border border-gray-200 border-l-4 border-l-[#D32F2F] border-r-4 border-r-[#0B5B31] p-4 rounded-xl shadow-sm">
                <Text className="text-xl font-black text-slate mb-2">Extension Accepted</Text>
                <Text className="text-slate font-medium text-xs mb-1">New Total Payout: <Text className="font-bold text-moss">₹{totalAmount}</Text></Text>
                <Text className="text-slate font-medium text-xs">New End Time: <Text className="font-bold text-charcoal">{formattedEndTime}</Text></Text>
              </View>
            );
          } else if (isJobEnded) {
            return (
              <View className="mt-3 bg-white border border-gray-200 border-l-4 border-l-[#D32F2F] border-r-4 border-r-[#0B5B31] p-4 rounded-xl shadow-sm flex-row justify-center">
                <View className="flex-1">
                  <Text className="text-slate font-bold text-sm">Shift Completed</Text>
                  <Text className="text-muted text-[10px] mt-0.5">Waiting for Store Manager to rate and approve your shift to receive payment.</Text>
                </View>
              </View>
            );
          } else {
            return (
              <View className="mt-3 bg-white border border-gray-200 border-l-4 border-l-[#D32F2F] border-r-4 border-r-[#0B5B31] p-4 rounded-xl items-center shadow-sm">
                <Text className="text-xl font-black text-slate">Verified</Text>
                <Text className="text-muted text-[11px] mt-1 text-center font-medium">Your shift is in progress.</Text>
              </View>
            );
          }
        })()}

        {job.assignment_status === 'completed' && job.rating_score && (
          <View className="mt-3 bg-white border border-gray-200 border-l-4 border-l-[#D32F2F] border-r-4 border-r-[#0B5B31] p-4 rounded-xl items-center shadow-sm">
            <Text className="text-muted text-[10px] uppercase font-bold tracking-wider mb-2">Manager Rating</Text>
            <View className="flex-row mb-2">
              {[1, 2, 3, 4, 5].map((star) => (
                <Feather
                  key={star}
                  name="star"
                  size={20}
                  color={star <= job.rating_score ? "#0B5B31" : "#D1D5DB"}
                  style={{ marginRight: 4 }}
                  fill={star <= job.rating_score ? "#0B5B31" : "transparent"}
                />
              ))}
            </View>
            <Text className="text-xl font-black text-slate mb-2">{job.rating_score}.0 / 5.0</Text>

            {job.rating_tags && job.rating_tags.length > 0 && (
              <View className="flex-row flex-wrap justify-center mt-1">
                {job.rating_tags.map((tag: string, idx: number) => (
                  <View key={idx} className="bg-gray-100 border border-gray-200 px-2 py-1 rounded-md m-1">
                    <Text className="text-slate text-[10px] font-bold">{tag}</Text>
                  </View>
                ))}
              </View>
            )}

            {job.rating_feedback ? (
              <Text className="text-muted text-xs text-center mt-3 italic">"{job.rating_feedback}"</Text>
            ) : null}
          </View>
        )}

        {job.assignment_status === 'accepted' && canCancelJob(job.shift_date, job.start_time) && (
          <TouchableOpacity
            onPress={() => handleCancelJob(job.request_id)}
            disabled={cancellingJobId !== null && cancellingJobId !== job.request_id}
            className="mt-2 bg-clay/10 border border-red-200 py-3 rounded-xl items-center flex-row justify-center"
          >
            {cancellingJobId === job.request_id ? (
              <ActivityIndicator size="small" color="#D32F2F" />
            ) : (
              <>
                <Feather name="x-circle" size={16} color="#D32F2F" style={{ marginRight: 6 }} />
                <Text className="text-clay font-bold">Cancel Job</Text>
              </>
            )}
          </TouchableOpacity>
        )}
      </View>
    );
  };

  const isCloseToBottom = ({ layoutMeasurement, contentOffset, contentSize }: any) => {
    const paddingToBottom = 20;
    return layoutMeasurement.height + contentOffset.y >= contentSize.height - paddingToBottom;
  };

  if (loading && !userProfile) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: '#ffffff', alignItems: 'center', justifyContent: 'center' }}>
        <ActivityIndicator size="large" color="#0B5B31" />
      </SafeAreaView>
    );
  }

  return (
    <Watermark>
      <SafeAreaView style={{ flex: 1 }} className="flex-1 bg-transparent" edges={['top', 'left', 'right']}>
        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ flexGrow: 1, paddingBottom: 40 }} className="flex-1" showsVerticalScrollIndicator={false} bounces={false}>

          {/* Header Area */}
          <View style={{ backgroundColor: '#FFFFFF', paddingTop: 8, paddingBottom: 8, paddingHorizontal: 24, shadowColor: '#000', shadowOffset: { width: 0, height: 8 }, shadowOpacity: 0.05, shadowRadius: 16, elevation: 8, zIndex: 10 }}>
            <View className="flex-row justify-between items-center mb-2">
              <View className="flex-row items-center">
                <TouchableOpacity
                  onPress={() => router.push('/profile')}
                  className="bg-cream h-12 w-12 rounded-full items-center justify-center mr-3 shadow-sm border border-gray-200"
                >
                  <Text className="text-moss font-bold text-xl">{userProfile?.first_name?.charAt(0).toUpperCase() || 'L'}</Text>
                </TouchableOpacity>
                <View>
                  <Text style={{ fontSize: 26, fontWeight: '800', color: '#3C3C3B', letterSpacing: -0.5 }}>Hi, {userProfile?.first_name ? userProfile.first_name.charAt(0).toUpperCase() + userProfile.first_name.slice(1).toLowerCase() : 'User'}</Text>
                  <Text style={{ fontSize: 12, fontWeight: '600', marginTop: 2 }}>
                    <Text style={{ color: '#0B5B31' }}>Sah</Text>
                    <Text style={{ color: '#D32F2F' }}>Yogi</Text>
                  </Text>
                </View>
              </View>

              {/* Top Right Bell & Logo */}
              <View className="flex-row items-center">
                <NotificationBell style={{ marginRight: 10 }} />
                <Image
                  source={require('../assets/images/newlogo.png')}
                  style={{ width: 75, height: 75, resizeMode: 'contain' }}
                />
              </View>
            </View>

            {/* Decorative Brand Line - Absolute Bottom */}
            <View style={{ position: 'absolute', bottom: 0, left: 0, right: 0, height: 8, flexDirection: 'row', overflow: 'hidden' }}>
              <View style={{ flex: 1, backgroundColor: '#0B5B31' }} />
              <View style={{ width: 0, height: 0, borderTopWidth: 8, borderTopColor: '#0B5B31', borderRightWidth: 8, borderRightColor: 'transparent', marginLeft: -1 }} />
              <View style={{ width: 4, height: 8, backgroundColor: 'transparent' }} />
              <View style={{ width: 0, height: 0, borderBottomWidth: 8, borderBottomColor: '#D32F2F', borderLeftWidth: 8, borderLeftColor: 'transparent', marginRight: -1 }} />
              <View style={{ flex: 1, backgroundColor: '#D32F2F' }} />
            </View>


          </View>

          <View className="px-5 pt-6 pb-20">
            {activeTab === 'modules' && (
              <View>
                {/* Domain & Worker Header */}
                <View
                  className="bg-white rounded-3xl p-5 mb-5 shadow-sm border border-sage/10"
                  style={{ borderLeftWidth: 6, borderLeftColor: '#D32F2F', borderRightWidth: 6, borderRightColor: '#0B5B31' }}
                >
                  <View className="flex-row justify-between items-center mb-4">
                    <View className="flex-row items-center flex-1">
                      <View className="h-12 w-12 rounded-full bg-moss/10 items-center justify-center border border-moss/20 mr-3">
                        <Text className="text-moss text-lg font-bold">{userProfile?.first_name?.charAt(0).toUpperCase() || 'U'}</Text>
                      </View>
                      <View className="flex-1">
                        <Text className="text-slate text-lg font-extrabold" numberOfLines={1}>
                          {userProfile ? `${userProfile.first_name} ${userProfile.last_name}`.toUpperCase() : 'STUDENT'}
                        </Text>
                        <View className="flex-row items-center mt-0.5">
                          <Text className="text-muted text-xs font-semibold">Domain: </Text>
                          <Text className="text-moss text-xs font-extrabold">{workerDomain?.name || 'Selected Domain'}</Text>
                        </View>
                      </View>
                    </View>
                    <TouchableOpacity
                      onPress={() => router.push('/preferences' as any)}
                      className="bg-moss/10 px-3 py-1.5 rounded-full flex-row items-center border border-moss/20"
                    >
                      <Feather name="sliders" size={12} color="#0B5B31" style={{ marginRight: 4 }} />
                      <Text className="text-moss text-xs font-bold">Preferences</Text>
                    </TouchableOpacity>
                  </View>

                  {/* Progress Header */}
                  {selectedCategoryFilter === 'all' ? (
                    <>
                      <View className="mb-2 flex-row justify-between">
                        <Text className="text-slate font-bold text-xs uppercase tracking-wider">Overall Training Completion</Text>
                        <Text className="text-moss font-extrabold text-xs">{completedCount} of {totalCount} ({completionPercent}%)</Text>
                      </View>
                      <View className="h-2 bg-sage/20 rounded-full mb-3 overflow-hidden flex-row">
                        <View className="h-full bg-moss rounded-full" style={{ width: `${completionPercent}%` }} />
                      </View>
                      <Text className="text-muted text-xs leading-relaxed">
                        Pass quizzes across your selected categories to get certified and unlock shifts.
                      </Text>
                    </>
                  ) : (() => {
                    const activeCat = userCategories.find(c => c.category_id === selectedCategoryFilter);
                    const catProg = activeCat ? getCategoryProgress(activeCat) : null;
                    if (!catProg) return null;
                    return (
                      <>
                        <View className="mb-2 flex-row justify-between items-center">
                          <Text className="text-slate font-bold text-xs uppercase tracking-wider">{activeCat?.name} Progress</Text>
                          <Text className="text-moss font-extrabold text-xs">{catProg.passed} of {catProg.total} ({catProg.percent}%)</Text>
                        </View>
                        <View className="h-2 bg-sage/20 rounded-full mb-3 overflow-hidden flex-row">
                          <View className="h-full bg-moss rounded-full" style={{ width: `${catProg.percent}%` }} />
                        </View>
                        {catProg.isCertified ? (
                          <View className="bg-emerald-50 p-2.5 rounded-xl border border-emerald-200 flex-row items-center">
                            <Feather name="check-circle" size={14} color="#15803D" style={{ marginRight: 6 }} />
                            <Text className="text-emerald-800 text-xs font-bold flex-1">
                              Certified in {activeCat?.name}! You can now receive shifts for this category.
                            </Text>
                          </View>
                        ) : (
                          <Text className="text-muted text-xs leading-relaxed">
                            Pass all {catProg.total} modules in {activeCat?.name} to unlock certification.
                          </Text>
                        )}
                      </>
                    );
                  })()}
                </View>

                {/* Category Filter Selector Pills */}
                <View className="mb-5">
                  <Text className="text-xs font-bold text-slate uppercase tracking-wider mb-2.5">Filter by Category</Text>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingRight: 10 }}>
                    {/* All Categories Pill */}
                    <TouchableOpacity
                      onPress={() => setSelectedCategoryFilter('all')}
                      style={{
                        backgroundColor: selectedCategoryFilter === 'all' ? '#0B5B31' : '#FFFFFF',
                        borderColor: selectedCategoryFilter === 'all' ? '#0B5B31' : '#E5E7EB',
                        borderWidth: 1.5,
                        borderRadius: 20,
                        paddingHorizontal: 14,
                        paddingVertical: 8,
                        marginRight: 8,
                        flexDirection: 'row',
                        alignItems: 'center'
                      }}
                    >
                      <Feather
                        name="grid"
                        size={14}
                        color={selectedCategoryFilter === 'all' ? '#FFFFFF' : '#6B7280'}
                        style={{ marginRight: 6 }}
                      />
                      <Text style={{ color: selectedCategoryFilter === 'all' ? '#FFFFFF' : '#1A1A1A', fontWeight: '700', fontSize: 13 }}>
                        All ({modules.length})
                      </Text>
                    </TouchableOpacity>

                    {/* Specific Categories Pills */}
                    {userCategories.map(cat => {
                      const isSelected = selectedCategoryFilter === cat.category_id;
                      const catProg = getCategoryProgress(cat);
                      return (
                        <TouchableOpacity
                          key={cat.category_id}
                          onPress={() => setSelectedCategoryFilter(cat.category_id)}
                          style={{
                            backgroundColor: isSelected ? '#0B5B31' : '#FFFFFF',
                            borderColor: isSelected ? '#0B5B31' : '#E5E7EB',
                            borderWidth: 1.5,
                            borderRadius: 20,
                            paddingHorizontal: 14,
                            paddingVertical: 8,
                            marginRight: 8,
                            flexDirection: 'row',
                            alignItems: 'center'
                          }}
                        >
                          <MaterialCommunityIcons
                            name={getCategoryIcon(cat.name)}
                            size={16}
                            color={isSelected ? '#FFFFFF' : '#0B5B31'}
                            style={{ marginRight: 6 }}
                          />
                          <Text style={{ color: isSelected ? '#FFFFFF' : '#1A1A1A', fontWeight: '700', fontSize: 13 }}>
                            {cat.name}
                          </Text>
                          {catProg.isCertified ? (
                            <View style={{ backgroundColor: isSelected ? '#FFFFFF33' : '#DCFCE7', borderRadius: 999, paddingHorizontal: 6, paddingVertical: 1, marginLeft: 6 }}>
                              <Text style={{ color: isSelected ? '#FFFFFF' : '#15803D', fontSize: 10, fontWeight: '800' }}>✓</Text>
                            </View>
                          ) : catProg.total > 0 ? (
                            <View style={{ backgroundColor: isSelected ? '#FFFFFF33' : '#F3F4F6', borderRadius: 999, paddingHorizontal: 6, paddingVertical: 1, marginLeft: 6 }}>
                              <Text style={{ color: isSelected ? '#FFFFFF' : '#6B7280', fontSize: 10, fontWeight: '700' }}>
                                {catProg.passed}/{catProg.total}
                              </Text>
                            </View>
                          ) : null}
                        </TouchableOpacity>
                      );
                    })}
                  </ScrollView>
                </View>

                {/* Modules List Header */}
                <View className="mb-4 flex-row justify-between items-center">
                  <Text className="text-xl font-bold text-charcoal">
                    {selectedCategoryFilter === 'all'
                      ? 'Training Content'
                      : `${userCategories.find(c => c.category_id === selectedCategoryFilter)?.name || 'Category'} Modules`}
                  </Text>
                  <Text className="text-muted text-xs font-semibold">
                    {selectedCategoryFilter === 'all'
                      ? `${modules.length} lessons`
                      : `${modules.filter(m => (m.category_id && m.category_id === selectedCategoryFilter) || (m.category_name && m.category_name.toLowerCase() === (userCategories.find(c => c.category_id === selectedCategoryFilter)?.name || '').toLowerCase())).length} lessons`}
                  </Text>
                </View>

                {loading ? (
                  <ActivityIndicator size="large" color="#0B5B31" className="mt-10" />
                ) : error ? (
                  <Text className="text-clay/80 text-center mt-10">{error}</Text>
                ) : (
                  (() => {
                    // Filter modules
                    const displayModules = selectedCategoryFilter === 'all'
                      ? modules
                      : modules.filter(m => {
                          const activeCat = userCategories.find(c => c.category_id === selectedCategoryFilter);
                          if (!activeCat) return true;
                          if (m.category_id && m.category_id === activeCat.category_id) return true;
                          if (m.category_name && m.category_name.toLowerCase() === activeCat.name.toLowerCase()) return true;
                          return false;
                        });

                    if (displayModules.length === 0) {
                      return (
                        <View className="bg-cream rounded-3xl p-8 shadow-sm border border-sage/10 items-center justify-center py-12">
                          <Feather name="book-open" size={32} color="#9CA3AF" style={{ marginBottom: 10 }} />
                          <Text className="text-base font-bold text-charcoal text-center mb-1">No Modules Found</Text>
                          <Text className="text-muted text-xs text-center leading-relaxed">
                            No training modules are currently mapped to this category.
                          </Text>
                        </View>
                      );
                    }

                    return displayModules.map((module) => (
                      <View
                        key={module.id}
                        className="bg-cream rounded-3xl p-5 mb-5 shadow-sm border border-sage/10"
                      >
                        <TouchableOpacity
                          onPress={() => {
                            if (module.status !== 'locked') {
                              handleStartLesson(module);
                            }
                          }}
                          activeOpacity={module.status === 'locked' ? 1 : 0.7}
                        >
                          <View className="flex-row mb-4">
                            {/* Thumbnail / Icon */}
                            <View className="w-24 h-24 bg-sage/10 rounded-2xl mr-4 overflow-hidden relative">
                              <View className="absolute inset-0 bg-sage/30 opacity-50" />
                              <View className="absolute inset-0 items-center justify-center">
                                <View className={`w-10 h-10 rounded-full items-center justify-center ${module.status === 'locked' ? 'bg-gray-800/60' : module.status === 'quiz_passed' ? 'bg-moss/50' : 'bg-moss/80'}`}>
                                  <Text className="text-white text-lg">{module.status === 'locked' ? '🔒' : module.status === 'quiz_passed' ? '✓' : '▶'}</Text>
                                </View>
                              </View>
                            </View>

                            {/* Details */}
                            <View className="flex-1 justify-between py-1">
                              <View>
                                <View className="bg-moss/10 self-start px-2.5 py-1 rounded-full mb-2 flex-row items-center border border-moss/20">
                                  <MaterialCommunityIcons
                                    name={getCategoryIcon(module.category_name)}
                                    size={12}
                                    color="#0B5B31"
                                    style={{ marginRight: 4 }}
                                  />
                                  <Text className="text-moss text-[10px] font-bold tracking-wider">{module.category_name}</Text>
                                </View>
                                <Text className="font-bold text-charcoal text-base leading-tight mb-1" numberOfLines={2}>
                                  {module.title}
                                </Text>
                                <Text className="text-muted text-xs" numberOfLines={2}>
                                  {module.overview_text}
                                </Text>
                              </View>
                            </View>
                          </View>

                          {/* Actions */}
                          <View className="flex-row items-center justify-between mt-2 pt-4 border-t border-gray-50">
                            <View className="flex-row items-center">
                              <Text className="text-gray-400 mr-2">⏱</Text>
                              <Text className="text-muted text-xs font-medium">{module.duration_text}</Text>
                            </View>

                            {module.status === 'locked' ? (
                              <View className="bg-sage/10 px-5 py-2.5 rounded-full flex-row items-center">
                                <Text className="text-sage mr-2">🔒</Text>
                                <Text className="text-sage font-bold">Locked</Text>
                              </View>
                            ) : module.status === 'quiz_passed' ? (
                              <View
                                className="bg-moss/5 px-5 py-2.5 rounded-full flex-row items-center border border-moss/20"
                              >
                                <Text className="text-moss font-bold mr-2">✓ Passed</Text>
                                <Text className="text-moss/80 text-xs font-medium bg-moss/10 px-2 py-0.5 rounded-md">{module.highest_quiz_score}%</Text>
                              </View>
                            ) : (
                              <View
                                className="bg-moss px-5 py-2.5 rounded-full flex-row items-center shadow-sm"
                              >
                                <Text className="text-white mr-2">▶</Text>
                                <Text className="text-white font-bold">Start Lesson</Text>
                              </View>
                            )}
                          </View>
                        </TouchableOpacity>

                        {/* Topics Pills */}
                        {module.key_module_topics && module.key_module_topics.length > 0 && (
                          <View className="flex-row items-center mt-5 pt-1">
                            <Text className="text-sage text-xs font-medium mr-3">Topics:</Text>
                            <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                              {module.key_module_topics.map((topic, idx) => (
                                <View key={idx} className="border border-gray-200 rounded-full px-3 py-1 mr-2 bg-white shadow-sm">
                                  <Text className="text-muted text-xs">{topic}</Text>
                                </View>
                              ))}
                            </ScrollView>
                          </View>
                        )}
                      </View>
                    ));
                  })()
                )}
              </View>
            )}

            {activeTab === 'certificate' && (
              <View>
                {/* Category Switcher Tabs for Certificates */}
                <View className="mb-5">
                  <Text className="text-xs font-bold text-slate uppercase tracking-wider mb-2.5">
                    Select Category Certificate
                  </Text>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingRight: 10 }}>
                    {userCategories.map(cat => {
                      const catProg = getCategoryProgress(cat);
                      const isCert = certifiedCategoryIds.includes(cat.category_id) || catProg.isCertified;
                      const isSelected = (selectedCertCategory?.category_id || userCategories[0]?.category_id) === cat.category_id;
                      return (
                        <TouchableOpacity
                          key={cat.category_id}
                          onPress={() => setSelectedCertCategory(cat)}
                          style={{
                            backgroundColor: isSelected ? '#0B5B31' : '#FFFFFF',
                            borderColor: isSelected ? '#0B5B31' : '#E5E7EB',
                            borderWidth: 1.5,
                            borderRadius: 20,
                            paddingHorizontal: 14,
                            paddingVertical: 10,
                            marginRight: 8,
                            flexDirection: 'row',
                            alignItems: 'center'
                          }}
                        >
                          <MaterialCommunityIcons
                            name={getCategoryIcon(cat.name)}
                            size={18}
                            color={isSelected ? '#FFFFFF' : '#0B5B31'}
                            style={{ marginRight: 6 }}
                          />
                          <Text style={{ color: isSelected ? '#FFFFFF' : '#1A1A1A', fontWeight: '700', fontSize: 13 }}>
                            {cat.name}
                          </Text>
                          {isCert ? (
                            <View style={{ backgroundColor: isSelected ? '#FFFFFF33' : '#DCFCE7', borderRadius: 999, paddingHorizontal: 6, paddingVertical: 1, marginLeft: 6 }}>
                              <Text style={{ color: isSelected ? '#FFFFFF' : '#15803D', fontSize: 10, fontWeight: '800' }}>✓</Text>
                            </View>
                          ) : (
                            <View style={{ backgroundColor: isSelected ? '#FFFFFF33' : '#F3F4F6', borderRadius: 999, paddingHorizontal: 6, paddingVertical: 1, marginLeft: 6 }}>
                              <Text style={{ color: isSelected ? '#FFFFFF' : '#9CA3AF', fontSize: 10 }}>🔒</Text>
                            </View>
                          )}
                        </TouchableOpacity>
                      );
                    })}
                  </ScrollView>
                </View>

                {/* Render Selected Category Certificate OR Locked Notice */}
                {(() => {
                  const targetCat = selectedCertCategory || userCategories[0];
                  if (!targetCat) {
                    return (
                      <View className="bg-cream rounded-3xl p-8 shadow-sm border border-sage/10 items-center justify-center py-16">
                        <Feather name="award" size={32} color="#9CA3AF" style={{ marginBottom: 10 }} />
                        <Text className="text-base font-bold text-charcoal text-center mb-1">No Categories Selected</Text>
                        <Text className="text-muted text-xs text-center">Please select your preferred categories in the preferences screen.</Text>
                      </View>
                    );
                  }

                  const catProg = getCategoryProgress(targetCat);
                  const isCert = certifiedCategoryIds.includes(targetCat.category_id) || catProg.isCertified;

                  if (isCert) {
                    // Category-Specific Certificate View
                    const catCode = (targetCat.name || 'CERT').replace(/[^a-zA-Z]/g, '').substring(0, 4).toUpperCase();
                    const initials = userProfile
                      ? `${(userProfile.first_name || 'SHY').substring(0, 3)}${(userProfile.last_name || '84').substring(0, 2)}`.toUpperCase()
                      : '0001';
                    const certNo = `SHY-${catCode}-${initials}-26`;

                    return (
                      <View className="bg-cream rounded-3xl p-6 shadow-sm border border-sage/10 items-center justify-center min-h-[400px]">
                        <ViewShot ref={certificateRef} options={{ format: 'png', quality: 1.0 }} style={{ width: '100%', backgroundColor: 'white', borderRadius: 12 }}>
                          <View className="w-full bg-[#FAFBFB] rounded-xl p-3 items-center justify-center relative shadow-lg overflow-hidden border border-gray-200" style={{ aspectRatio: 1.414 }}>
                            {/* Decorative Brand Line - Absolute Top */}
                            <View style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 6, flexDirection: 'row', zIndex: 30 }}>
                              <View style={{ flex: 1, backgroundColor: '#0B5B31' }} />
                              <View style={{ width: 0, height: 0, borderTopWidth: 6, borderTopColor: '#0B5B31', borderRightWidth: 6, borderRightColor: 'transparent', marginLeft: -1 }} />
                              <View style={{ width: 4, height: 6, backgroundColor: 'transparent' }} />
                              <View style={{ width: 0, height: 0, borderBottomWidth: 6, borderBottomColor: '#D32F2F', borderLeftWidth: 6, borderLeftColor: 'transparent', marginRight: -1 }} />
                              <View style={{ flex: 1, backgroundColor: '#D32F2F' }} />
                            </View>

                            {/* Decorative Brand Line - Absolute Bottom */}
                            <View style={{ position: 'absolute', bottom: 0, left: 0, right: 0, height: 6, flexDirection: 'row', zIndex: 30 }}>
                              <View style={{ flex: 1, backgroundColor: '#0B5B31' }} />
                              <View style={{ width: 0, height: 0, borderTopWidth: 6, borderTopColor: '#0B5B31', borderRightWidth: 6, borderRightColor: 'transparent', marginLeft: -1 }} />
                              <View style={{ width: 4, height: 6, backgroundColor: 'transparent' }} />
                              <View style={{ width: 0, height: 0, borderBottomWidth: 6, borderBottomColor: '#D32F2F', borderLeftWidth: 6, borderLeftColor: 'transparent', marginRight: -1 }} />
                              <View style={{ flex: 1, backgroundColor: '#D32F2F' }} />
                            </View>

                            {/* Branding Logo - Top Left */}
                            <View className="absolute top-0 left-0 z-20">
                              <Image
                                source={require('../assets/images/newlogo.png')}
                                style={{ width: 80, height: 45, resizeMode: 'contain' }}
                              />
                            </View>

                            {/* Certificate ID - Top Right */}
                            <View className="absolute top-4 right-5 z-20">
                              <Text className="text-moss text-[6.5px] font-bold tracking-widest uppercase">
                                CERT. NO: {certNo}
                              </Text>
                            </View>

                            {/* Main Content Centered */}
                            <View className="items-center z-10 w-full mt-2">
                              <Text className="text-2xl font-serif font-bold text-moss mb-0.5">CERTIFICATE</Text>
                              <Text className="text-[9px] text-moss tracking-widest uppercase font-bold mb-3">
                                of completion in {targetCat.name}
                              </Text>
                              <Text className="text-sage italic text-[10px] mb-1">This is proudly presented to</Text>
                              <View className="px-4 w-full border-b border-sage/20 pb-1 mb-2">
                                <Text className="text-xl font-bold text-slate w-full text-center" numberOfLines={1} adjustsFontSizeToFit>
                                  {userProfile ? `${userProfile.first_name} ${userProfile.last_name}`.toUpperCase() : 'STUDENT NAME'}
                                </Text>
                              </View>
                              <Text className="text-sage italic text-center text-[9px] px-6 leading-tight">
                                For successfully demonstrating competence and completing all required training modules in {targetCat.name} under the SahYogi program.
                              </Text>
                            </View>

                            {/* Date - Bottom Left */}
                            <View className="absolute bottom-3 left-4 items-center w-20 z-10">
                              <Text className="text-slate font-bold border-b border-sage/30 pb-0.5 w-full text-center text-[10px]">
                                {(() => {
                                  const formatDate = (date: Date) => {
                                    const d = String(date.getDate()).padStart(2, '0');
                                    const m = String(date.getMonth() + 1).padStart(2, '0');
                                    const y = date.getFullYear();
                                    return `${d}/${m}/${y}`;
                                  };
                                  const completedMods = catProg.modules.filter(m => m.status === 'quiz_passed' && m.completed_at);
                                  if (completedMods.length > 0) {
                                    const maxDate = new Date(Math.max(...completedMods.map(m => new Date(m.completed_at as string).getTime())));
                                    return formatDate(maxDate);
                                  }
                                  return formatDate(new Date());
                                })()}
                              </Text>
                              <Text className="text-sage text-[7px] uppercase font-bold tracking-wider mt-0.5">Date</Text>
                            </View>

                            {/* Seal - Bottom Right */}
                            <View className="absolute bottom-7 right-4 z-10 opacity-85" style={{ transform: [{ scale: 0.5 }, { rotate: '-12deg' }], transformOrigin: 'bottom right' }}>
                              <View className="border-[3px] border-[#991b1b] rounded-lg p-[2px]">
                                <View className="border border-[#991b1b] rounded-[4px] px-3 py-1 items-center justify-center bg-white/50">
                                  <Text className="text-[#991b1b] text-[8px] font-black uppercase tracking-widest mb-0.5" style={{ fontFamily: 'serif' }}>SahYogi</Text>
                                  <Text className="text-[#991b1b] text-[11px] font-black uppercase tracking-[0.15em]" style={{ fontFamily: 'serif' }}>Verified</Text>
                                </View>
                              </View>
                            </View>
                          </View>
                        </ViewShot>

                        <View className="mt-8 items-center justify-center w-full">
                          <TouchableOpacity onPress={shareCertificate} className="bg-clay px-8 py-3.5 rounded-full flex-row items-center shadow-md">
                            <Feather name="share" size={18} color="white" style={{ marginRight: 8 }} />
                            <Text className="font-bold text-white tracking-wide text-sm">Share Certificate</Text>
                          </TouchableOpacity>
                        </View>
                      </View>
                    );
                  } else {
                    // Category Certificate Locked View
                    return (
                      <View className="bg-cream rounded-3xl p-6 shadow-sm border border-sage/10 items-center justify-center min-h-[360px]">
                        <View className="w-16 h-16 rounded-full bg-amber-50 items-center justify-center border border-amber-200 mb-4">
                          <Feather name="lock" size={28} color="#D97706" />
                        </View>
                        <Text className="text-xl font-extrabold text-charcoal mb-2 text-center">
                          {targetCat.name} Certificate Locked
                        </Text>
                        <Text className="text-muted text-xs text-center px-4 mb-6 leading-relaxed">
                          Complete all training lessons and quizzes in {targetCat.name} to earn this certificate and unlock job shifts posted in this category.
                        </Text>

                        <View className="w-full bg-white rounded-2xl p-4 border border-gray-100 mb-6">
                          <View className="flex-row justify-between mb-2">
                            <Text className="text-xs font-bold text-slate">{targetCat.name} Progress</Text>
                            <Text className="text-xs font-bold text-moss">
                              {catProg.passed} of {catProg.total} Passed ({catProg.percent}%)
                            </Text>
                          </View>
                          <View className="h-2 bg-gray-100 rounded-full overflow-hidden">
                            <View className="h-full bg-moss rounded-full" style={{ width: `${catProg.percent}%` }} />
                          </View>
                        </View>

                        <TouchableOpacity
                          onPress={() => {
                            setSelectedCategoryFilter(targetCat.category_id);
                            setActiveTab('modules');
                          }}
                          className="bg-moss px-8 py-3.5 rounded-full flex-row items-center shadow-md"
                        >
                          <Feather name="book-open" size={16} color="white" style={{ marginRight: 8 }} />
                          <Text className="font-bold text-white text-sm">Start {targetCat.name} Training</Text>
                        </TouchableOpacity>
                      </View>
                    );
                  }
                })()}
              </View>
            )}

            {activeTab === 'jobs' && (
              <View className="mt-4">
                <View className="mb-6 flex-row justify-between items-center">
                  <View>
                    <Text className="text-2xl font-bold text-charcoal">Your Shifts</Text>
                    <Text className="text-muted mt-1">Accept and manage your jobs.</Text>
                  </View>
                  <TouchableOpacity onPress={fetchJobs} className="bg-sage/10 p-2.5 rounded-full shadow-sm">
                    <Feather name="refresh-cw" size={16} color="#666666" />
                  </TouchableOpacity>
                </View>

                <View className="flex-row bg-sage/20 rounded-full p-1 mb-6">
                  <Pressable
                    style={{ flex: 1, paddingVertical: 10, borderRadius: 9999, alignItems: 'center', backgroundColor: jobsTab === 'available' ? '#ffffff' : 'transparent', shadowOpacity: jobsTab === 'available' ? 0.05 : 0 }}
                    onPress={() => setJobsTab('available')}
                  >
                    <Text style={{ fontWeight: 'bold', color: jobsTab === 'available' ? '#0B5B31' : '#6B7280' }}>Available</Text>
                  </Pressable>
                  <Pressable
                    style={{ flex: 1, paddingVertical: 10, borderRadius: 9999, alignItems: 'center', backgroundColor: jobsTab === 'accepted' ? '#ffffff' : 'transparent', shadowOpacity: jobsTab === 'accepted' ? 0.05 : 0 }}
                    onPress={() => setJobsTab('accepted')}
                  >
                    <Text style={{ fontWeight: 'bold', color: jobsTab === 'accepted' ? '#0B5B31' : '#6B7280' }}>Accepted</Text>
                  </Pressable>
                </View>

                {/* Category Filter for Available Jobs */}
                {jobsTab === 'available' && certifiedCategoryIds.length > 0 && (
                  <View className="mb-4">
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingRight: 10 }}>
                      <TouchableOpacity
                        onPress={() => setAvailableJobsCategoryFilter('all')}
                        style={{
                          backgroundColor: availableJobsCategoryFilter === 'all' ? '#0B5B31' : '#FFFFFF',
                          borderColor: availableJobsCategoryFilter === 'all' ? '#0B5B31' : '#E5E7EB',
                          borderWidth: 1.5,
                          borderRadius: 20,
                          paddingHorizontal: 12,
                          paddingVertical: 6,
                          marginRight: 8,
                          flexDirection: 'row',
                          alignItems: 'center'
                        }}
                      >
                        <Text style={{ color: availableJobsCategoryFilter === 'all' ? '#FFFFFF' : '#1A1A1A', fontWeight: '700', fontSize: 12 }}>
                          All Certified Shifts
                        </Text>
                      </TouchableOpacity>
                      {userCategories
                        .filter(c => certifiedCategoryIds.includes(c.category_id))
                        .map(cat => {
                          const isSel = availableJobsCategoryFilter === cat.category_id;
                          return (
                            <TouchableOpacity
                              key={cat.category_id}
                              onPress={() => setAvailableJobsCategoryFilter(cat.category_id)}
                              style={{
                                backgroundColor: isSel ? '#0B5B31' : '#FFFFFF',
                                borderColor: isSel ? '#0B5B31' : '#E5E7EB',
                                borderWidth: 1.5,
                                borderRadius: 20,
                                paddingHorizontal: 12,
                                paddingVertical: 6,
                                marginRight: 8,
                                flexDirection: 'row',
                                alignItems: 'center'
                              }}
                            >
                              <MaterialCommunityIcons
                                name={getCategoryIcon(cat.name)}
                                size={14}
                                color={isSel ? '#FFFFFF' : '#0B5B31'}
                                style={{ marginRight: 4 }}
                              />
                              <Text style={{ color: isSel ? '#FFFFFF' : '#1A1A1A', fontWeight: '700', fontSize: 12 }}>
                                {cat.name}
                              </Text>
                            </TouchableOpacity>
                          );
                        })}
                    </ScrollView>
                  </View>
                )}

                {jobsLoading ? (
                  <ActivityIndicator size="large" color="#0B5B31" className="mt-10" />
                ) : jobsTab === 'available' ? (
                  (() => {
                    const filteredAvailable = availableJobs.filter(job => {
                      if (availableJobsCategoryFilter === 'all') return true;
                      const activeCat = userCategories.find(c => c.category_id === availableJobsCategoryFilter);
                      if (!activeCat) return true;
                      if (job.category_id && job.category_id === activeCat.category_id) return true;
                      if (job.category_name && job.category_name.toLowerCase() === activeCat.name.toLowerCase()) return true;
                      return false;
                    });

                    if (filteredAvailable.length === 0) {
                      return (
                        <View className="bg-cream rounded-3xl p-8 shadow-sm border border-sage/10 items-center justify-center py-20 mt-4">
                          <Text className="text-xl font-bold text-charcoal mb-3 text-center">No Jobs Available</Text>
                          <Text className="text-muted text-center leading-relaxed">
                            {availableJobsCategoryFilter === 'all'
                              ? 'Wait for jobs to get hosted. We will notify you when matching opportunities are available in your area.'
                              : `No open shifts found for ${userCategories.find(c => c.category_id === availableJobsCategoryFilter)?.name || 'this category'} right now.`}
                          </Text>
                        </View>
                      );
                    }

                    return (
                      <>
                        {filteredAvailable.map((job) => (
                          <View key={job.request_id} className="bg-cream rounded-3xl p-5 mb-5 shadow-sm border border-sage/10">
                            <View className="flex-row justify-between items-start mb-4">
                              <View className="flex-1 pr-4">
                                <View className="flex-row items-center mb-2 flex-wrap">
                                  <View className="bg-moss/10 self-start px-3 py-1.5 rounded-full flex-row items-center border border-moss/20 mr-2">
                                    <Feather name="briefcase" size={12} color="#0B5B31" style={{ marginRight: 6 }} />
                                    <Text className="text-moss text-[10px] font-bold tracking-wider uppercase">{job.store_name}</Text>
                                  </View>
                                  {job.category_name && (
                                    <View className="bg-emerald-50 self-start px-2.5 py-1.5 rounded-full flex-row items-center border border-emerald-200">
                                      <MaterialCommunityIcons name={getCategoryIcon(job.category_name)} size={12} color="#0B5B31" style={{ marginRight: 4 }} />
                                      <Text className="text-emerald-800 text-[10px] font-bold tracking-wider uppercase">{job.category_name}</Text>
                                    </View>
                                  )}
                                </View>
                                <View className="flex-row items-center mb-1.5 flex-wrap">
                                  <Text className="font-bold text-charcoal text-xl leading-tight mr-1">{job.job_name}</Text>
                                  <TouchableOpacity onPress={() => setStatusModal({ visible: true, title: 'Job Description', message: job.job_description || job.description || 'No description available for this job.', isError: false })} style={{ padding: 4 }}>
                                    <Feather name="info" size={20} color="#6B7280" />
                                  </TouchableOpacity>
                                </View>
                                <View className="flex-row items-start">
                                  <Feather name="map-pin" size={12} color="#6B7280" style={{ marginTop: 2, marginRight: 4 }} />
                                  <Text className="text-muted text-xs flex-1 leading-relaxed">{job.address}{job.city ? `, ${job.city}` : ''}</Text>
                                </View>
                                {job.google_map_link && (
                                  <TouchableOpacity
                                    onPress={() => Linking.openURL(job.google_map_link)}
                                    className="mt-1 flex-row items-center bg-sage/10 self-start px-2 py-1 rounded"
                                  >
                                    <Feather name="navigation" size={10} color="#0B5B31" style={{ marginRight: 4 }} />
                                    <Text className="text-sage text-[10px] font-bold">See Distance</Text>
                                  </TouchableOpacity>
                                )}
                              </View>
                              <View className="bg-clay px-3 py-2.5 rounded-2xl items-center min-w-[75px] shadow-sm">
                                <Text className="text-white font-bold text-xl">₹{job.base_compensation * job.hours_duration}</Text>
                                <Text className="text-white text-[9px] font-bold uppercase tracking-wider mt-0.5">{job.hours_duration} {job.hours_duration == 1 ? "Hour" : "Hours"}</Text>
                              </View>
                            </View>

                            <View className="flex-row bg-sand rounded-2xl p-3.5 mb-5 border border-sage/10 justify-around shadow-sm">
                              <View className="items-center">
                                <Text className="text-sage text-[9px] uppercase font-bold tracking-widest mb-1.5">Date</Text>
                                <View className="flex-row items-center">
                                  <Feather name="calendar" size={12} color="#666666" style={{ marginRight: 5 }} />
                                  <Text className="text-slate font-semibold text-xs">{job.shift_date ? job.shift_date.split('-').reverse().join('-') : ''}</Text>
                                </View>
                              </View>
                              <View className="w-[1px] bg-sage/20 h-full" />
                              <View className="items-center">
                                <Text className="text-sage text-[9px] uppercase font-bold tracking-widest mb-1.5">Time</Text>
                                <View className="flex-row items-center">
                                  <Feather name="clock" size={12} color="#666666" style={{ marginRight: 5 }} />
                                  <Text className="text-slate font-semibold text-xs">{job.start_time.substring(0, 5)}</Text>
                                </View>
                              </View>
                              <View className="w-[1px] bg-sage/20 h-full" />
                              <View className="items-center">
                                <Text className="text-sage text-[9px] uppercase font-bold tracking-widest mb-1.5">Duration</Text>
                                <Text className="text-slate font-semibold text-xs">{job.hours_duration} hrs</Text>
                              </View>
                            </View>

                            <Button
                              title="Accept Job"
                              onPress={() => handleAcceptJob(job.request_id)}
                              loading={acceptingJobId === job.request_id}
                              disabled={acceptingJobId !== null && acceptingJobId !== job.request_id}
                            />
                          </View>
                        ))}
                        {loadingMoreAvailable && (
                          <ActivityIndicator size="small" color="#0B5B31" style={{ marginVertical: 10 }} />
                        )}
                      </>
                    );
                  })()
                ) : (
                  totalAcceptedCount === 0 ? (
                    <View className="bg-white rounded-3xl p-8 shadow-sm border border-gray-100 items-center justify-center py-20 mt-4">
                      <Text className="text-xl font-bold text-charcoal mb-3 text-center">No Accepted Jobs</Text>
                      <Text className="text-muted text-center leading-relaxed">
                        You haven't accepted any jobs yet. Check the Available tab for opportunities.
                      </Text>
                    </View>
                  ) : (
                    <>
                      {/* Today Accordion */}
                      <TouchableOpacity
                        onPress={() => toggleSection('today')}
                        className="flex-row justify-between items-center bg-cream p-4 rounded-xl shadow-sm border border-sage/10 mb-3"
                      >
                        <View className="flex-row items-center">
                          <Text className="text-base font-bold text-charcoal">Jobs Today</Text>
                          <View className="bg-primary-100 px-2 py-0.5 rounded-full ml-3">
                            <Text className="text-primary-700 text-xs font-bold">{acceptedToday.length}</Text>
                          </View>
                        </View>
                        <Feather name={expandedSections.today ? 'chevron-up' : 'chevron-down'} size={20} color="#666666" />
                      </TouchableOpacity>

                      {expandedSections.today && (
                        <View className="mb-4">
                          {acceptedToday.length === 0 ? (
                            <View className="bg-white rounded-3xl p-6 shadow-sm border border-gray-100 items-center justify-center">
                              <Text className="text-muted text-sm">No job scheduled for today</Text>
                            </View>
                          ) : (
                            <>
                              {acceptedToday.map(renderAcceptedJobCard)}
                              {hasMoreToday && (
                                <TouchableOpacity onPress={() => fetchAcceptedCategory('today', true)} disabled={loadingToday} className="py-3 items-center">
                                  {loadingToday ? <ActivityIndicator size="small" color="#0B5B31" /> : <Text className="text-primary-700 font-bold">Load More</Text>}
                                </TouchableOpacity>
                              )}
                            </>
                          )}
                        </View>
                      )}

                      {/* Upcoming Accordion */}
                      <TouchableOpacity
                        onPress={() => toggleSection('upcoming')}
                        className="flex-row justify-between items-center bg-cream p-4 rounded-xl shadow-sm border border-sage/10 mb-3"
                      >
                        <View className="flex-row items-center">
                          <Text className="text-base font-bold text-charcoal">Upcoming Jobs</Text>
                          <View className="bg-primary-100 px-2 py-0.5 rounded-full ml-3">
                            <Text className="text-primary-700 text-xs font-bold">{acceptedUpcoming.length}</Text>
                          </View>
                        </View>
                        <Feather name={expandedSections.upcoming ? 'chevron-up' : 'chevron-down'} size={20} color="#666666" />
                      </TouchableOpacity>

                      {expandedSections.upcoming && (
                        <View className="mb-4">
                          {acceptedUpcoming.length === 0 ? (
                            <View className="bg-white rounded-3xl p-6 shadow-sm border border-gray-100 items-center justify-center">
                              <Text className="text-muted text-sm">No upcoming jobs</Text>
                            </View>
                          ) : (
                            <>
                              {acceptedUpcoming.map(renderAcceptedJobCard)}
                              {hasMoreUpcoming && (
                                <TouchableOpacity onPress={() => fetchAcceptedCategory('upcoming', true)} disabled={loadingUpcoming} className="py-3 items-center">
                                  {loadingUpcoming ? <ActivityIndicator size="small" color="#0B5B31" /> : <Text className="text-primary-700 font-bold">Load More</Text>}
                                </TouchableOpacity>
                              )}
                            </>
                          )}
                        </View>
                      )}

                      {/* Past Accordion */}
                      <TouchableOpacity
                        onPress={() => toggleSection('past')}
                        className="flex-row justify-between items-center bg-cream p-4 rounded-xl shadow-sm border border-sage/10 mb-3"
                      >
                        <View className="flex-row items-center">
                          <Text className="text-base font-bold text-charcoal">Past Jobs</Text>
                          <View className="bg-primary-100 px-2 py-0.5 rounded-full ml-3">
                            <Text className="text-primary-700 text-xs font-bold">{acceptedPast.length}</Text>
                          </View>
                        </View>
                        <Feather name={expandedSections.past ? 'chevron-up' : 'chevron-down'} size={20} color="#666666" />
                      </TouchableOpacity>

                      {expandedSections.past && (
                        <View className="mb-4">
                          {acceptedPast.length === 0 ? (
                            <View className="bg-white rounded-3xl p-6 shadow-sm border border-gray-100 items-center justify-center">
                              <Text className="text-muted text-sm">No past jobs</Text>
                            </View>
                          ) : (
                            <>
                              {acceptedPast.map(renderAcceptedJobCard)}
                              {hasMorePast && (
                                <TouchableOpacity onPress={() => fetchAcceptedCategory('past', true)} disabled={loadingPast} className="py-3 items-center">
                                  {loadingPast ? <ActivityIndicator size="small" color="#0B5B31" /> : <Text className="text-primary-700 font-bold">Load More</Text>}
                                </TouchableOpacity>
                              )}
                            </>
                          )}
                        </View>
                      )}
                    </>
                  )
                )}
              </View>
            )}
          </View>
        </ScrollView>

        {/* Status Modal Popup */}
        <StatusModal
          visible={statusModal.visible}
          title={statusModal.title}
          message={statusModal.message}
          isError={statusModal.isError}
          onClose={() => setStatusModal(prev => ({ ...prev, visible: false }))}
        />

        {/* Bottom Navigation */}
        <View
          className="flex-row justify-around items-center bg-cream pt-3 px-2"
          style={{ paddingBottom: Math.max(insets.bottom, 0), shadowColor: '#000', shadowOffset: { width: 0, height: -8 }, shadowOpacity: 0.06, shadowRadius: 16, elevation: 16 }}
        >
          {/* Decorative Brand Line - Absolute Top */}
          <View style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 6, flexDirection: 'row', zIndex: 100, overflow: 'hidden' }}>
            <View style={{ flex: 1, backgroundColor: '#0B5B31' }} />
            <View style={{ width: 0, height: 0, borderTopWidth: 6, borderTopColor: '#0B5B31', borderRightWidth: 6, borderRightColor: 'transparent', marginLeft: -1 }} />
            <View style={{ width: 4, height: 6, backgroundColor: 'transparent' }} />
            <View style={{ width: 0, height: 0, borderBottomWidth: 6, borderBottomColor: '#D32F2F', borderLeftWidth: 6, borderLeftColor: 'transparent', marginRight: -1 }} />
            <View style={{ flex: 1, backgroundColor: '#D32F2F' }} />
          </View>
          <TouchableOpacity
            onPress={() => setActiveTab('modules')}
            className="items-center flex-1"
          >
            <Feather name="book-open" size={22} color={activeTab === 'modules' ? '#111827' : '#9CA3AF'} style={{ marginBottom: 2 }} />
            <Text className={`text-[10px] font-medium tracking-wide ${activeTab === 'modules' ? 'text-charcoal' : 'text-gray-400'}`}>Modules</Text>
          </TouchableOpacity>

          <TouchableOpacity
            onPress={() => setActiveTab('certificate')}
            className="items-center flex-1"
          >
            <Feather name="award" size={22} color={activeTab === 'certificate' ? '#111827' : '#9CA3AF'} style={{ marginBottom: 2 }} />
            <View className="flex-row items-center">
              <Text className={`text-[10px] font-medium tracking-wide ${activeTab === 'certificate' ? 'text-charcoal' : 'text-gray-400'}`}>Certificate</Text>
              {certifiedCategoryIds.length > 0 && (
                <View className="w-1.5 h-1.5 rounded-full bg-moss ml-1" />
              )}
            </View>
          </TouchableOpacity>

          <TouchableOpacity
            onPress={() => hasCertifiedAccess ? setActiveTab('jobs') : showToast('Complete training in at least 1 category to unlock Jobs')}
            className="items-center flex-1"
          >
            <Feather name="briefcase" size={22} color={activeTab === 'jobs' ? '#111827' : '#9CA3AF'} style={{ marginBottom: 2, opacity: hasCertifiedAccess ? 1 : 0.5 }} />
            <View className="flex-row items-center">
              <Text className={`text-[10px] font-medium tracking-wide ${activeTab === 'jobs' ? 'text-charcoal' : 'text-gray-400'}`}>Jobs</Text>
              {!hasCertifiedAccess && <Feather name="lock" size={10} color="#9CA3AF" style={{ marginLeft: 2 }} />}
            </View>
          </TouchableOpacity>
        </View>

        {/* Congrats Popup */}
        <Modal visible={showCongrats} animationType="slide" transparent={true}>
          <View className="flex-1 bg-black/60 justify-center items-center p-6">
            <View className="bg-cream w-full rounded-3xl p-8 items-center shadow-xl">
              <Text className="text-6xl mb-6">🎓</Text>
              <Text className="text-2xl font-bold text-charcoal mb-2 text-center">Congratulations!</Text>
              <Text className="text-muted text-center mb-8">
                You have successfully completed all the training modules. You are now certified and eligible for jobs!
              </Text>
              <TouchableOpacity
                onPress={() => {
                  setShowCongrats(false);
                  setActiveTab('certificate');
                }}
                className="bg-moss w-full py-4 rounded-xl items-center shadow-md shadow-primary-600/30"
              >
                <Text className="text-white font-bold text-lg">View Certificate</Text>
              </TouchableOpacity>
            </View>
          </View>
        </Modal>

        {/* Extension Request Modal */}
        {(() => {
          const pendingExtensionJob = acceptedToday.find(job => job.extension_status === 'pending');
          if (!pendingExtensionJob) return null;

          const extensionAmount = (pendingExtensionJob.extension_hours * pendingExtensionJob.base_compensation * 1.10).toFixed(2);

          return (
            <Modal visible={true} animationType="slide" transparent={true}>
              <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'flex-end' }}>
                <View style={{ backgroundColor: '#FFFFFF', borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 24 }}>
                  <Text style={{ fontSize: 20, fontWeight: '700', color: '#1A1A1A', marginBottom: 12 }}>Shift Extension Request</Text>

                  <View style={{ backgroundColor: '#F0FDF4', borderRadius: 12, padding: 16, marginBottom: 20, borderWidth: 1, borderColor: '#DCFCE7' }}>
                    <Text style={{ fontSize: 15, color: '#4B5563', marginBottom: 8 }}>
                      The store manager has requested to extend your current shift.
                    </Text>
                    <Text style={{ fontSize: 16, fontWeight: '700', color: '#0B5B31' }}>
                      Additional Time: +{pendingExtensionJob.extension_hours} hours
                    </Text>
                    <Text style={{ fontSize: 14, color: '#15803D', marginTop: 4, fontWeight: '600' }}>
                      Premium Pay: ₹{extensionAmount}
                    </Text>
                  </View>

                  <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                    <TouchableOpacity
                      onPress={() => handleRespondExtension(pendingExtensionJob.job_assignment_id, 'rejected')}
                      disabled={respondingExtensionId !== null}
                      style={{ flex: 1, backgroundColor: '#F3F4F6', paddingVertical: 14, borderRadius: 12, alignItems: 'center', marginRight: 8 }}
                    >
                      <Text style={{ color: '#4B5563', fontSize: 16, fontWeight: '700' }}>Reject</Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                      onPress={() => handleRespondExtension(pendingExtensionJob.job_assignment_id, 'accepted')}
                      disabled={respondingExtensionId !== null}
                      style={{ flex: 1, backgroundColor: '#0B5B31', paddingVertical: 14, borderRadius: 12, alignItems: 'center', marginLeft: 8 }}
                    >
                      {respondingExtensionId === pendingExtensionJob.job_assignment_id ? (
                        <ActivityIndicator color="#FFFFFF" />
                      ) : (
                        <Text style={{ color: '#FFFFFF', fontSize: 16, fontWeight: '700' }}>Accept</Text>
                      )}
                    </TouchableOpacity>
                  </View>
                </View>
              </View>
            </Modal>
          );
        })()}

        {/* Prominent Location Disclosure Modal (Single Unified Message) */}
        <Modal
          visible={showLocationConsentModal}
          transparent
          animationType="fade"
          statusBarTranslucent
          onRequestClose={handleConsentNotNow}
        >
          <View style={{ flex: 1, backgroundColor: 'rgba(0, 0, 0, 0.65)', justifyContent: 'center', alignItems: 'center', padding: 20 }}>
            <View style={{ backgroundColor: '#FFFFFF', borderRadius: 28, padding: 24, width: '100%', maxWidth: 420, shadowColor: '#000', shadowOffset: { width: 0, height: 10 }, shadowOpacity: 0.25, shadowRadius: 20, elevation: 10 }}>

              {/* Header Icon & Title */}
              <View style={{ alignItems: 'center', marginBottom: 16 }}>
                <View style={{ width: 64, height: 64, borderRadius: 32, backgroundColor: '#E8F5E9', alignItems: 'center', justifyContent: 'center', marginBottom: 12 }}>
                  <Feather name="navigation" size={30} color="#0B5B31" />
                </View>
                <View style={{ backgroundColor: '#E8F5E9', paddingHorizontal: 12, paddingVertical: 4, borderRadius: 20, marginBottom: 8 }}>
                  <Text style={{ color: '#0B5B31', fontSize: 11, fontWeight: '700', letterSpacing: 0.8, textTransform: 'uppercase' }}>
                    Live Job Journey & ETA
                  </Text>
                </View>
                <Text style={{ fontSize: 22, fontWeight: '800', color: '#111827', textAlign: 'center' }}>
                  Location Access Required
                </Text>
              </View>

              {/* Main Disclosure Text */}
              <Text style={{ fontSize: 14, color: '#374151', lineHeight: 21, marginBottom: 14, fontWeight: '500' }}>
                SahYogi collects your location in the foreground to enable live job tracking and share your journey with your assigned store manager while you travel to an accepted job.
              </Text>

              {/* Feature Points */}
              <View style={{ backgroundColor: '#F0FDF4', borderRadius: 14, padding: 14, marginBottom: 14, borderWidth: 1, borderColor: '#DCFCE7' }}>
                <Text style={{ fontSize: 12, fontWeight: '700', color: '#166534', marginBottom: 8, textTransform: 'uppercase', letterSpacing: 0.5 }}>
                  This allows the assigned manager to see:
                </Text>
                <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 6 }}>
                  <Feather name="check-circle" size={15} color="#0B5B31" style={{ marginRight: 8 }} />
                  <Text style={{ fontSize: 13, color: '#166534', fontWeight: '600' }}>Your current location</Text>
                </View>
                <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 6 }}>
                  <Feather name="check-circle" size={15} color="#0B5B31" style={{ marginRight: 8 }} />
                  <Text style={{ fontSize: 13, color: '#166534', fontWeight: '600' }}>Whether you are en route</Text>
                </View>
                <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                  <Feather name="check-circle" size={15} color="#0B5B31" style={{ marginRight: 8 }} />
                  <Text style={{ fontSize: 13, color: '#166534', fontWeight: '600' }}>Your estimated arrival time (ETA)</Text>
                </View>
              </View>

              {/* Privacy and Timing Notice */}
              <View style={{ backgroundColor: '#F9FAFB', borderRadius: 12, padding: 12, marginBottom: 18, borderWidth: 1, borderColor: '#F3F4F6' }}>
                <Text style={{ fontSize: 12, color: '#4B5563', lineHeight: 18, marginBottom: 4 }}>
                  • Tracking starts only <Text style={{ fontWeight: '700', color: '#111827' }}>15 minutes before the start time</Text> of your relevant job shift.
                </Text>
                <Text style={{ fontSize: 12, color: '#4B5563', lineHeight: 18, marginBottom: 4 }}>
                  • Location is collected only in the <Text style={{ fontWeight: '700', color: '#111827' }}>foreground</Text> while the app is active. When the app or phone is closed, location cannot be accessed.
                </Text>
                <Text style={{ fontSize: 12, color: '#4B5563', lineHeight: 18 }}>
                  • Tracking automatically stops upon arrival or shift completion.
                </Text>
              </View>

              {/* Action Buttons */}
              <TouchableOpacity
                onPress={handleConsentAgreeAndContinue}
                activeOpacity={0.85}
                style={{ backgroundColor: '#0B5B31', paddingVertical: 15, borderRadius: 14, alignItems: 'center', marginBottom: 8, shadowColor: '#0B5B31', shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.2, shadowRadius: 8, elevation: 4 }}
              >
                <Text style={{ color: '#FFFFFF', fontSize: 15, fontWeight: '800', letterSpacing: 0.5 }}>
                  I AGREE & CONTINUE
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                onPress={handleConsentNotNow}
                activeOpacity={0.7}
                style={{ paddingVertical: 10, alignItems: 'center' }}
              >
                <Text style={{ color: '#6B7280', fontSize: 14, fontWeight: '600' }}>
                  NOT NOW
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </Modal>

      </SafeAreaView>
    </Watermark>
  );
}
