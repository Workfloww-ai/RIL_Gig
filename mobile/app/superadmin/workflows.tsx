import React, { useState, useEffect, useMemo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  TextInput,
  Switch,
  Modal,
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { Feather, Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { apiClient } from '../../src/api/client';

interface Workflow {
  id: string;
  title: string;
  description: string;
  trigger_lifecycle: string;
  category: string;
  notification_type: string;
  channels: string[];
  delivery_policy: string;
  cooldown_seconds: number;
  title_template: string;
  body_template: string;
  is_active: boolean;
  version_number?: number;
}

export default function SuperadminWorkflowsScreen() {
  const [workflows, setWorkflows] = useState<Workflow[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [activeTab, setActiveTab] = useState<'WORKER' | 'STORE_MANAGER' | 'ALL'>('WORKER');
  const [searchQuery, setSearchQuery] = useState<string>('');

  // Edit Modal State
  const [selectedWorkflow, setSelectedWorkflow] = useState<Workflow | null>(null);
  const [editModalVisible, setEditModalVisible] = useState<boolean>(false);
  const [saving, setSaving] = useState<boolean>(false);

  // Form Fields
  const [editTitle, setEditTitle] = useState<string>('');
  const [editDescription, setEditDescription] = useState<string>('');
  const [editTitleTemplate, setEditTitleTemplate] = useState<string>('');
  const [editBodyTemplate, setEditBodyTemplate] = useState<string>('');
  const [editChannels, setEditChannels] = useState<string[]>(['IN_APP', 'PUSH']);
  const [editPolicy, setEditPolicy] = useState<string>('PARALLEL');
  const [editCooldown, setEditCooldown] = useState<string>('300');

  // Simulation Modal State
  const [simModalVisible, setSimModalVisible] = useState<boolean>(false);
  const [simulating, setSimulating] = useState<boolean>(false);
  const [simResult, setSimResult] = useState<{ title: string; body: string } | null>(null);

  const fetchWorkflows = async () => {
    try {
      const res = await apiClient.get('/notifications/workflows');
      if (res?.data && Array.isArray(res.data)) {
        setWorkflows(res.data);
      }
    } catch (err: any) {
      console.error('Failed to load workflows', err);
      Alert.alert('Error', 'Failed to load notification workflows from server.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    fetchWorkflows();
  }, []);

  const handleToggleStatus = async (wf: Workflow) => {
    const updatedStatus = !wf.is_active;
    // Optimistic UI update
    setWorkflows((prev) =>
      prev.map((item) => (item.id === wf.id ? { ...item, is_active: updatedStatus } : item))
    );

    try {
      await apiClient.patch(`/notifications/workflows/${wf.id}/status`, {
        is_active: updatedStatus,
      });
    } catch (err) {
      console.error('Failed to toggle workflow status', err);
      // Revert on error
      setWorkflows((prev) =>
        prev.map((item) => (item.id === wf.id ? { ...item, is_active: !updatedStatus } : item))
      );
      Alert.alert('Error', 'Failed to update workflow active state.');
    }
  };

  const openEditModal = (wf: Workflow) => {
    setSelectedWorkflow(wf);
    setEditTitle(wf.title || '');
    setEditDescription(wf.description || '');
    setEditTitleTemplate(wf.title_template || '');
    setEditBodyTemplate(wf.body_template || '');
    setEditChannels(wf.channels || ['IN_APP', 'PUSH']);
    setEditPolicy(wf.delivery_policy || 'PARALLEL');
    setEditCooldown(String(wf.cooldown_seconds ?? 0));
    setEditModalVisible(true);
  };

  const handleSaveWorkflow = async () => {
    if (!selectedWorkflow) return;
    setSaving(true);
    try {
      const payload = {
        title: editTitle,
        description: editDescription,
        trigger_lifecycle: selectedWorkflow.trigger_lifecycle,
        category: selectedWorkflow.category,
        notification_type: selectedWorkflow.notification_type,
        title_template: editTitleTemplate,
        body_template: editBodyTemplate,
        channels: editChannels,
        delivery_policy: editPolicy,
        cooldown_seconds: parseInt(editCooldown, 10) || 0,
        is_active: selectedWorkflow.is_active,
      };

      const res = await apiClient.put(`/notifications/workflows/${selectedWorkflow.id}`, payload);
      if (res?.data?.success) {
        Alert.alert('Success', 'Workflow configuration saved successfully.');
        setEditModalVisible(false);
        fetchWorkflows();
      }
    } catch (err: any) {
      console.error('Failed to update workflow', err);
      Alert.alert('Save Failed', err?.response?.data?.detail || 'Failed to save workflow changes.');
    } finally {
      setSaving(false);
    }
  };

  const handleSimulate = async (wf: Workflow) => {
    setSelectedWorkflow(wf);
    setSimModalVisible(true);
    setSimulating(true);
    setSimResult(null);

    const sampleContext = {
      job: {
        title: 'Inventory Assistant',
        role: 'Cashier',
        store_name: 'Smart Bazaar Indiranagar',
        date: 'Tomorrow, 9:00 AM',
        total_payout: 1200,
        hourly_rate: 150,
      },
      worker: {
        name: 'Ravi Kumar',
        phone: '+91 9876543210',
        rating: 4.9,
      },
      subscriber: {
        first_name: 'Priya',
        full_name: 'Priya Sharma',
      },
      feedback: {
        rating: 5,
        comments: 'Excellent customer service and punctuality.',
        store_name: 'Smart Bazaar Indiranagar',
      },
      payment: {
        amount: 1200,
        transaction_id: 'TXN9812481',
        status: 'SUCCESS',
      },
      certificate: {
        title: 'POS Systems Certification',
        category: 'Cashier & Billing',
      },
      announcement: {
        title: 'Extended Shift Bonus',
        message: 'Get 1.5x payout on all weekend inventory shifts.',
      },
    };

    try {
      const res = await apiClient.post('/notifications/workflows/simulate', {
        trigger_lifecycle: wf.trigger_lifecycle,
        title_template: editModalVisible ? editTitleTemplate : wf.title_template,
        body_template: editModalVisible ? editBodyTemplate : wf.body_template,
        sample_context: sampleContext,
      });

      if (res?.data) {
        setSimResult({
          title: res.data.rendered_title,
          body: res.data.rendered_body,
        });
      }
    } catch (err) {
      console.error('Simulation failed', err);
      Alert.alert('Error', 'Simulation execution failed.');
    } finally {
      setSimulating(false);
    }
  };

  const toggleChannel = (channel: string) => {
    if (editChannels.includes(channel)) {
      if (editChannels.length === 1) {
        Alert.alert('Channel Required', 'At least one delivery channel must remain enabled.');
        return;
      }
      setEditChannels(editChannels.filter((c) => c !== channel));
    } else {
      setEditChannels([...editChannels, channel]);
    }
  };

  const insertToken = (token: string) => {
    setEditBodyTemplate((prev) => prev + ` {{ ${token} }}`);
  };

  // Filter workflows
  const filteredWorkflows = useMemo(() => {
    return workflows.filter((wf) => {
      // Tab filter
      if (activeTab === 'WORKER' && wf.category !== 'WORKER_FLOW') return false;
      if (activeTab === 'STORE_MANAGER' && wf.category !== 'STORE_MANAGER_FLOW') return false;

      // Search filter
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const matchTitle = (wf.title || '').toLowerCase().includes(q);
        const matchTrigger = (wf.trigger_lifecycle || '').toLowerCase().includes(q);
        const matchDesc = (wf.description || '').toLowerCase().includes(q);
        return matchTitle || matchTrigger || matchDesc;
      }
      return true;
    });
  }, [workflows, activeTab, searchQuery]);

  const workerCount = workflows.filter((w) => w.category === 'WORKER_FLOW').length;
  const smCount = workflows.filter((w) => w.category === 'STORE_MANAGER_FLOW').length;
  const activeCount = workflows.filter((w) => w.is_active).length;

  return (
    <View style={styles.container}>
      {/* Top Title Banner */}
      <View style={styles.headerBanner}>
        <View style={styles.bannerRow}>
          <View>
            <Text style={styles.bannerTitle}>Workflow Automation</Text>
            <Text style={styles.bannerSubtitle}>
              Configure real-time event triggers, notification channels & templates
            </Text>
          </View>
          <TouchableOpacity
            onPress={() => {
              setRefreshing(true);
              fetchWorkflows();
            }}
            style={styles.refreshBtn}
            activeOpacity={0.7}
          >
            <Feather name="refresh-cw" size={18} color="#0B5B31" />
          </TouchableOpacity>
        </View>

        {/* Stats Pill Row */}
        <View style={styles.statsRow}>
          <View style={styles.statBadge}>
            <Text style={styles.statNumber}>{workflows.length}</Text>
            <Text style={styles.statLabel}>Total</Text>
          </View>
          <View style={[styles.statBadge, { borderColor: '#10B981' }]}>
            <Text style={[styles.statNumber, { color: '#059669' }]}>{activeCount}</Text>
            <Text style={styles.statLabel}>Active</Text>
          </View>
          <View style={[styles.statBadge, { borderColor: '#3B82F6' }]}>
            <Text style={[styles.statNumber, { color: '#2563EB' }]}>{workerCount}</Text>
            <Text style={styles.statLabel}>Worker</Text>
          </View>
          <View style={[styles.statBadge, { borderColor: '#8B5CF6' }]}>
            <Text style={[styles.statNumber, { color: '#7C3AED' }]}>{smCount}</Text>
            <Text style={styles.statLabel}>Manager</Text>
          </View>
        </View>
      </View>

      {/* Tabs */}
      <View style={styles.tabContainer}>
        <TouchableOpacity
          style={[styles.tabBtn, activeTab === 'WORKER' && styles.tabBtnActive]}
          onPress={() => setActiveTab('WORKER')}
        >
          <Text style={[styles.tabText, activeTab === 'WORKER' && styles.tabTextActive]}>
            Worker Flows ({workerCount})
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.tabBtn, activeTab === 'STORE_MANAGER' && styles.tabBtnActive]}
          onPress={() => setActiveTab('STORE_MANAGER')}
        >
          <Text style={[styles.tabText, activeTab === 'STORE_MANAGER' && styles.tabTextActive]}>
            Manager Flows ({smCount})
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.tabBtn, activeTab === 'ALL' && styles.tabBtnActive]}
          onPress={() => setActiveTab('ALL')}
        >
          <Text style={[styles.tabText, activeTab === 'ALL' && styles.tabTextActive]}>
            All ({workflows.length})
          </Text>
        </TouchableOpacity>
      </View>

      {/* Search Input */}
      <View style={styles.searchContainer}>
        <Feather name="search" size={16} color="#9CA3AF" style={{ marginRight: 8 }} />
        <TextInput
          style={styles.searchInput}
          placeholder="Filter by title, trigger event or role..."
          placeholderTextColor="#9CA3AF"
          value={searchQuery}
          onChangeText={setSearchQuery}
        />
        {searchQuery ? (
          <TouchableOpacity onPress={() => setSearchQuery('')}>
            <Feather name="x-circle" size={16} color="#9CA3AF" />
          </TouchableOpacity>
        ) : null}
      </View>

      {/* Workflows List */}
      {loading ? (
        <View style={styles.centerContainer}>
          <ActivityIndicator size="large" color="#0B5B31" />
          <Text style={{ marginTop: 12, color: '#6B7280', fontSize: 14 }}>
            Loading notification workflows...
          </Text>
        </View>
      ) : (
        <ScrollView
          contentContainerStyle={styles.listContent}
          showsVerticalScrollIndicator={false}
        >
          {filteredWorkflows.map((wf) => (
            <View key={wf.id} style={styles.card}>
              {/* Card Header */}
              <View style={styles.cardHeader}>
                <View style={{ flex: 1, paddingRight: 12 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap' }}>
                    <Text style={styles.cardTitle}>{wf.title}</Text>
                  </View>
                  <View style={styles.triggerBadge}>
                    <Text style={styles.triggerText}>{wf.trigger_lifecycle}</Text>
                  </View>
                </View>
                <Switch
                  value={wf.is_active}
                  onValueChange={() => handleToggleStatus(wf)}
                  trackColor={{ false: '#D1D5DB', true: '#A7F3D0' }}
                  thumbColor={wf.is_active ? '#059669' : '#9CA3AF'}
                />
              </View>

              {/* Description */}
              <Text style={styles.cardDescription}>{wf.description}</Text>

              {/* Template Preview */}
              <View style={styles.previewBox}>
                <Text style={styles.previewTitleLabel}>Title:</Text>
                <Text style={styles.previewTitleText} numberOfLines={1}>
                  {wf.title_template}
                </Text>
                <Text style={styles.previewBodyLabel}>Body:</Text>
                <Text style={styles.previewBodyText} numberOfLines={2}>
                  {wf.body_template}
                </Text>
              </View>

              {/* Metadata Badges */}
              <View style={styles.metaRow}>
                {/* Channels */}
                <View style={styles.channelsList}>
                  {wf.channels.map((ch) => (
                    <View
                      key={ch}
                      style={[
                        styles.channelPill,
                        ch === 'IN_APP'
                          ? styles.channelInApp
                          : ch === 'PUSH'
                          ? styles.channelPush
                          : styles.channelEmail,
                      ]}
                    >
                      <Text style={styles.channelPillText}>{ch}</Text>
                    </View>
                  ))}
                </View>

                {/* Policy & Cooldown */}
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <View style={styles.policyBadge}>
                    <Text style={styles.policyText}>{wf.delivery_policy}</Text>
                  </View>
                  <View style={styles.cooldownBadge}>
                    <Feather name="clock" size={10} color="#6B7280" />
                    <Text style={styles.cooldownText}>
                      {wf.cooldown_seconds === 0 ? 'Instant' : `${wf.cooldown_seconds}s`}
                    </Text>
                  </View>
                </View>
              </View>

              {/* Action Buttons */}
              <View style={styles.actionRow}>
                <TouchableOpacity
                  style={styles.simulateBtn}
                  onPress={() => handleSimulate(wf)}
                  activeOpacity={0.7}
                >
                  <Feather name="play" size={14} color="#4B5563" />
                  <Text style={styles.simulateBtnText}>Simulate</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.customizeBtn}
                  onPress={() => openEditModal(wf)}
                  activeOpacity={0.8}
                >
                  <Feather name="edit-3" size={14} color="#FFFFFF" />
                  <Text style={styles.customizeBtnText}>Customize</Text>
                </TouchableOpacity>
              </View>
            </View>
          ))}

          {filteredWorkflows.length === 0 && (
            <View style={styles.emptyState}>
              <MaterialCommunityIcons name="bell-cancel-outline" size={48} color="#9CA3AF" />
              <Text style={styles.emptyTitle}>No Workflows Found</Text>
              <Text style={styles.emptySubtitle}>Try adjusting your search filter.</Text>
            </View>
          )}
        </ScrollView>
      )}

      {/* --- SUPERADMIN CUSTOMIZATION MODAL --- */}
      <Modal
        visible={editModalVisible}
        animationType="slide"
        transparent={true}
        onRequestClose={() => setEditModalVisible(false)}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={styles.modalOverlay}
        >
          <View style={styles.modalContent}>
            {/* Modal Header */}
            <View style={styles.modalHeader}>
              <View>
                <Text style={styles.modalTitle}>Customize Workflow</Text>
                <Text style={styles.modalSubtitle}>
                  Trigger: {selectedWorkflow?.trigger_lifecycle}
                </Text>
              </View>
              <TouchableOpacity
                onPress={() => setEditModalVisible(false)}
                style={styles.closeBtn}
              >
                <Feather name="x" size={20} color="#4B5563" />
              </TouchableOpacity>
            </View>

            <ScrollView showsVerticalScrollIndicator={false}>
              {/* Title Field */}
              <Text style={styles.fieldLabel}>Display Name</Text>
              <TextInput
                style={styles.input}
                value={editTitle}
                onChangeText={setEditTitle}
                placeholder="Workflow Title"
              />

              {/* Title Template */}
              <Text style={styles.fieldLabel}>Title Template</Text>
              <TextInput
                style={styles.input}
                value={editTitleTemplate}
                onChangeText={setEditTitleTemplate}
                placeholder="e.g. ⚡ New Shift: {{ job.title }}"
              />

              {/* Body Template */}
              <Text style={styles.fieldLabel}>Body Template</Text>
              <TextInput
                style={[styles.input, styles.textArea]}
                value={editBodyTemplate}
                onChangeText={setEditBodyTemplate}
                multiline={true}
                numberOfLines={3}
                placeholder="e.g. A new job is open for {{ subscriber.first_name }} at {{ job.store_name }}."
              />

              {/* Quick Variable Token Chips */}
              <Text style={styles.fieldLabel}>Insert Dynamic Variables</Text>
              <View style={styles.chipsRow}>
                {[
                  'job.title',
                  'job.store_name',
                  'job.date',
                  'job.total_payout',
                  'worker.name',
                  'worker.phone',
                  'subscriber.first_name',
                  'feedback.rating',
                  'payment.amount',
                  'certificate.title',
                ].map((token) => (
                  <TouchableOpacity
                    key={token}
                    style={styles.tokenChip}
                    onPress={() => insertToken(token)}
                  >
                    <Text style={styles.tokenChipText}>+{token}</Text>
                  </TouchableOpacity>
                ))}
              </View>

              {/* Delivery Channels */}
              <Text style={styles.fieldLabel}>Eligible Channels</Text>
              <View style={styles.channelSelectorRow}>
                {['IN_APP', 'PUSH', 'EMAIL'].map((ch) => {
                  const selected = editChannels.includes(ch);
                  return (
                    <TouchableOpacity
                      key={ch}
                      style={[
                        styles.channelToggleBtn,
                        selected && styles.channelToggleBtnActive,
                      ]}
                      onPress={() => toggleChannel(ch)}
                    >
                      <Feather
                        name={selected ? 'check-circle' : 'circle'}
                        size={16}
                        color={selected ? '#059669' : '#9CA3AF'}
                      />
                      <Text
                        style={[
                          styles.channelToggleText,
                          selected && styles.channelToggleTextActive,
                        ]}
                      >
                        {ch}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              {/* Delivery Policy & Cooldown */}
              <View style={{ flexDirection: 'row', gap: 12, marginTop: 12 }}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.fieldLabel}>Delivery Policy</Text>
                  <View style={{ flexDirection: 'row', gap: 6 }}>
                    {['PARALLEL', 'ORDERED_FALLBACK'].map((pol) => (
                      <TouchableOpacity
                        key={pol}
                        style={[
                          styles.policyOptionBtn,
                          editPolicy === pol && styles.policyOptionActive,
                        ]}
                        onPress={() => setEditPolicy(pol)}
                      >
                        <Text
                          style={[
                            styles.policyOptionText,
                            editPolicy === pol && styles.policyOptionTextActive,
                          ]}
                        >
                          {pol === 'PARALLEL' ? 'Parallel' : 'Fallback'}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                </View>

                <View style={{ flex: 1 }}>
                  <Text style={styles.fieldLabel}>Cooldown (Sec)</Text>
                  <TextInput
                    style={styles.input}
                    value={editCooldown}
                    onChangeText={setEditCooldown}
                    keyboardType="numeric"
                    placeholder="300"
                  />
                </View>
              </View>

              {/* Simulation inside edit */}
              <TouchableOpacity
                style={styles.simInModalBtn}
                onPress={() => selectedWorkflow && handleSimulate(selectedWorkflow)}
              >
                <Feather name="play" size={14} color="#0B5B31" />
                <Text style={styles.simInModalText}>Preview Rendered Notification</Text>
              </TouchableOpacity>
            </ScrollView>

            {/* Modal Actions */}
            <View style={styles.modalActionRow}>
              <TouchableOpacity
                style={styles.cancelBtn}
                onPress={() => setEditModalVisible(false)}
              >
                <Text style={styles.cancelBtnText}>Cancel</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.saveBtn}
                onPress={handleSaveWorkflow}
                disabled={saving}
              >
                {saving ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <>
                    <Feather name="save" size={16} color="#FFFFFF" />
                    <Text style={styles.saveBtnText}>Save Changes</Text>
                  </>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* --- SIMULATION MODAL --- */}
      <Modal
        visible={simModalVisible}
        animationType="fade"
        transparent={true}
        onRequestClose={() => setSimModalVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={[styles.modalContent, { maxHeight: '60%' }]}>
            <View style={styles.modalHeader}>
              <View>
                <Text style={styles.modalTitle}>Workflow Simulation</Text>
                <Text style={styles.modalSubtitle}>
                  Live Interpolation Dry-Run
                </Text>
              </View>
              <TouchableOpacity
                onPress={() => setSimModalVisible(false)}
                style={styles.closeBtn}
              >
                <Feather name="x" size={20} color="#4B5563" />
              </TouchableOpacity>
            </View>

            {simulating ? (
              <View style={{ padding: 40, alignItems: 'center' }}>
                <ActivityIndicator size="large" color="#0B5B31" />
                <Text style={{ marginTop: 12, color: '#6B7280' }}>
                  Evaluating variables and filters...
                </Text>
              </View>
            ) : (
              <View style={{ paddingVertical: 12 }}>
                <Text style={styles.fieldLabel}>Rendered Title</Text>
                <View style={styles.simResultCard}>
                  <Text style={styles.simResultTitle}>{simResult?.title}</Text>
                </View>

                <Text style={[styles.fieldLabel, { marginTop: 16 }]}>Rendered Body</Text>
                <View style={styles.simResultCard}>
                  <Text style={styles.simResultBody}>{simResult?.body}</Text>
                </View>

                <View style={styles.simContextBox}>
                  <Feather name="info" size={14} color="#0B5B31" />
                  <Text style={styles.simContextNote}>
                    Tokens safely fell back to schema defaults where context was omitted.
                  </Text>
                </View>
              </View>
            )}

            <TouchableOpacity
              style={[styles.saveBtn, { marginTop: 16 }]}
              onPress={() => setSimModalVisible(false)}
            >
              <Text style={styles.saveBtnText}>Close Preview</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F9FAFB',
  },
  headerBanner: {
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 20,
    paddingTop: 16,
    paddingBottom: 16,
    borderBottomWidth: 1,
    borderBottomColor: '#E5E7EB',
  },
  bannerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  bannerTitle: {
    fontSize: 20,
    fontWeight: '800',
    color: '#111827',
  },
  bannerSubtitle: {
    fontSize: 12,
    color: '#6B7280',
    marginTop: 2,
  },
  refreshBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#ECFDF5',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#A7F3D0',
  },
  statsRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 14,
  },
  statBadge: {
    flex: 1,
    backgroundColor: '#F9FAFB',
    borderRadius: 8,
    paddingVertical: 8,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  statNumber: {
    fontSize: 16,
    fontWeight: '800',
    color: '#111827',
  },
  statLabel: {
    fontSize: 11,
    color: '#6B7280',
    marginTop: 2,
    fontWeight: '500',
  },
  tabContainer: {
    flexDirection: 'row',
    paddingHorizontal: 16,
    paddingTop: 12,
    gap: 8,
  },
  tabBtn: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 8,
    backgroundColor: '#E5E7EB',
    alignItems: 'center',
  },
  tabBtnActive: {
    backgroundColor: '#0B5B31',
  },
  tabText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#4B5563',
  },
  tabTextActive: {
    color: '#FFFFFF',
  },
  searchContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    marginHorizontal: 16,
    marginTop: 12,
    marginBottom: 4,
    borderRadius: 8,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    height: 40,
  },
  searchInput: {
    flex: 1,
    fontSize: 13,
    color: '#111827',
  },
  listContent: {
    padding: 16,
    paddingBottom: 40,
  },
  centerContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    padding: 16,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.04,
    shadowRadius: 4,
    elevation: 2,
  },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
  },
  cardTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#111827',
  },
  triggerBadge: {
    backgroundColor: '#EFF6FF',
    alignSelf: 'flex-start',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 4,
    marginTop: 4,
  },
  triggerText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#1D4ED8',
  },
  cardDescription: {
    fontSize: 12,
    color: '#6B7280',
    marginTop: 8,
    lineHeight: 18,
  },
  previewBox: {
    backgroundColor: '#F9FAFB',
    borderRadius: 8,
    padding: 10,
    marginTop: 10,
    borderLeftWidth: 3,
    borderLeftColor: '#0B5B31',
  },
  previewTitleLabel: {
    fontSize: 10,
    fontWeight: '700',
    color: '#9CA3AF',
    textTransform: 'uppercase',
  },
  previewTitleText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#1F2937',
    marginBottom: 4,
  },
  previewBodyLabel: {
    fontSize: 10,
    fontWeight: '700',
    color: '#9CA3AF',
    textTransform: 'uppercase',
  },
  previewBodyText: {
    fontSize: 12,
    color: '#4B5563',
    lineHeight: 16,
  },
  metaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 12,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: '#F3F4F6',
  },
  channelsList: {
    flexDirection: 'row',
    gap: 4,
  },
  channelPill: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  channelInApp: {
    backgroundColor: '#DBEAFE',
  },
  channelPush: {
    backgroundColor: '#D1FAE5',
  },
  channelEmail: {
    backgroundColor: '#EDE9FE',
  },
  channelPillText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#1F2937',
  },
  policyBadge: {
    backgroundColor: '#F3F4F6',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  policyText: {
    fontSize: 10,
    fontWeight: '600',
    color: '#4B5563',
  },
  cooldownBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    backgroundColor: '#F3F4F6',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  cooldownText: {
    fontSize: 10,
    color: '#6B7280',
    fontWeight: '600',
  },
  actionRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 8,
    marginTop: 12,
  },
  simulateBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 6,
    backgroundColor: '#F3F4F6',
  },
  simulateBtnText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#4B5563',
  },
  customizeBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 6,
    backgroundColor: '#0B5B31',
  },
  customizeBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  emptyState: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 60,
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#374151',
    marginTop: 12,
  },
  emptySubtitle: {
    fontSize: 13,
    color: '#9CA3AF',
    marginTop: 4,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'flex-end',
  },
  modalContent: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: 20,
    maxHeight: '85%',
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 16,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#F3F4F6',
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: '#111827',
  },
  modalSubtitle: {
    fontSize: 12,
    color: '#6B7280',
    marginTop: 2,
  },
  closeBtn: {
    padding: 4,
  },
  fieldLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: '#374151',
    marginTop: 10,
    marginBottom: 6,
  },
  input: {
    backgroundColor: '#F9FAFB',
    borderWidth: 1,
    borderColor: '#D1D5DB',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontSize: 13,
    color: '#111827',
  },
  textArea: {
    height: 70,
    textAlignVertical: 'top',
  },
  chipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  tokenChip: {
    backgroundColor: '#ECFDF5',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 4,
    borderWidth: 1,
    borderColor: '#A7F3D0',
  },
  tokenChipText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#065F46',
  },
  channelSelectorRow: {
    flexDirection: 'row',
    gap: 8,
  },
  channelToggleBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 8,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#D1D5DB',
    backgroundColor: '#FFFFFF',
  },
  channelToggleBtnActive: {
    borderColor: '#059669',
    backgroundColor: '#ECFDF5',
  },
  channelToggleText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#6B7280',
  },
  channelToggleTextActive: {
    color: '#065F46',
  },
  policyOptionBtn: {
    flex: 1,
    paddingVertical: 8,
    alignItems: 'center',
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#D1D5DB',
    backgroundColor: '#FFFFFF',
  },
  policyOptionActive: {
    backgroundColor: '#0B5B31',
    borderColor: '#0B5B31',
  },
  policyOptionText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#4B5563',
  },
  policyOptionTextActive: {
    color: '#FFFFFF',
  },
  simInModalBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    marginTop: 16,
    paddingVertical: 10,
    borderRadius: 8,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
  },
  simInModalText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#0B5B31',
  },
  modalActionRow: {
    flexDirection: 'row',
    gap: 12,
    marginTop: 18,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: '#F3F4F6',
  },
  cancelBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 8,
    backgroundColor: '#F3F4F6',
    alignItems: 'center',
  },
  cancelBtnText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#4B5563',
  },
  saveBtn: {
    flex: 2,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 12,
    borderRadius: 8,
    backgroundColor: '#0B5B31',
  },
  saveBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  simResultCard: {
    backgroundColor: '#F9FAFB',
    borderRadius: 8,
    padding: 12,
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  simResultTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#111827',
  },
  simResultBody: {
    fontSize: 13,
    color: '#374151',
    lineHeight: 18,
  },
  simContextBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 12,
    backgroundColor: '#ECFDF5',
    padding: 10,
    borderRadius: 6,
  },
  simContextNote: {
    fontSize: 11,
    color: '#065F46',
    flex: 1,
  },
});
