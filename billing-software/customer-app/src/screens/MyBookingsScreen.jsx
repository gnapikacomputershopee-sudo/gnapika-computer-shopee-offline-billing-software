import React, { useState, useEffect, useCallback } from 'react';
import { View, Text, ScrollView, TextInput, TouchableOpacity, StyleSheet, ActivityIndicator, RefreshControl, } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { getCustomerBookings, getCustomerQuotations, } from '../services/apiService';
import { getSavedProfile } from '../config/api';
export const MyBookingsScreen = ({ route, navigation, }) => {
    const initialPhone = route?.params?.lookupPhone || '';
    const [phoneNumber, setPhoneNumber] = useState(initialPhone);
    const [activeTab, setActiveTab] = useState('services');
    const [serviceRequests, setServiceRequests] = useState([]);
    const [quotationRequests, setQuotationRequests] = useState([]);
    const [isLoading, setIsLoading] = useState(false);
    const [isRefreshing, setIsRefreshing] = useState(false);
    // Load saved phone if available
    useEffect(() => {
        if (!phoneNumber) {
            getSavedProfile().then((p) => {
                if (p?.phone) {
                    setPhoneNumber(p.phone);
                    loadRequests(p.phone);
                }
            });
        }
        else {
            loadRequests(phoneNumber);
        }
    }, [initialPhone]);
    const loadRequests = useCallback(async (phone, showIndicator = true) => {
        const clean = phone.trim();
        if (!clean || clean.length < 10)
            return;
        if (showIndicator)
            setIsLoading(true);
        try {
            const [services, quotes] = await Promise.allSettled([
                getCustomerBookings(clean),
                getCustomerQuotations(clean),
            ]);
            if (services.status === 'fulfilled') {
                setServiceRequests(services.value);
            }
            if (quotes.status === 'fulfilled') {
                setQuotationRequests(quotes.value);
            }
        }
        catch (err) {
            console.error('Error fetching requests', err);
        }
        finally {
            setIsLoading(false);
            setIsRefreshing(false);
        }
    }, []);
    const onRefresh = () => {
        setIsRefreshing(true);
        loadRequests(phoneNumber, false);
    };
    function getStatusBadge(status) {
        switch (status) {
            case 'accepted':
                return {
                    label: 'Accepted & Assigned',
                    bg: '#dcfce7',
                    text: '#15803d',
                    icon: 'checkmark-circle',
                };
            case 'rejected':
                return {
                    label: 'Request Rejected',
                    bg: '#fee2e2',
                    text: '#b91c1c',
                    icon: 'close-circle',
                };
            case 'in_progress':
                return {
                    label: 'In Progress',
                    bg: '#e0f2fe',
                    text: '#0369a1',
                    icon: 'hammer',
                };
            case 'completed':
                return {
                    label: 'Completed',
                    bg: '#f3e8ff',
                    text: '#7e22ce',
                    icon: 'ribbon',
                };
            default:
                return {
                    label: 'Pending Review',
                    bg: '#fef3c7',
                    text: '#b45309',
                    icon: 'time',
                };
        }
    }
    return (<View style={styles.container}>
      {/* Header */}
      <View style={styles.header}>
        <Text style={styles.headerTitle}>Track Requests & Live Chat</Text>
        <Text style={styles.headerSub}>Check approval status and chat with our team</Text>

        {/* Phone Lookup Bar */}
        <View style={styles.searchBar}>
          <Ionicons name="call-outline" size={18} color="#64748b"/>
          <TextInput style={styles.searchInput} placeholder="Enter your 10-digit mobile number" keyboardType="phone-pad" maxLength={10} value={phoneNumber} onChangeText={setPhoneNumber} onSubmitEditing={() => loadRequests(phoneNumber)}/>
          <TouchableOpacity style={styles.searchBtn} onPress={() => loadRequests(phoneNumber)}>
            <Text style={styles.searchBtnText}>Search</Text>
          </TouchableOpacity>
        </View>

        {/* Tab Toggle */}
        <View style={styles.tabBar}>
          <TouchableOpacity style={[styles.tabBtn, activeTab === 'services' && styles.tabBtnActive]} onPress={() => setActiveTab('services')}>
            <Text style={[
            styles.tabBtnText,
            activeTab === 'services' && styles.tabBtnTextActive,
        ]}>
              Service Bookings ({serviceRequests.length})
            </Text>
          </TouchableOpacity>

          <TouchableOpacity style={[styles.tabBtn, activeTab === 'quotations' && styles.tabBtnActive]} onPress={() => setActiveTab('quotations')}>
            <Text style={[
            styles.tabBtnText,
            activeTab === 'quotations' && styles.tabBtnTextActive,
        ]}>
              Quotations ({quotationRequests.length})
            </Text>
          </TouchableOpacity>
        </View>
      </View>

      <ScrollView contentContainerStyle={styles.scrollContent} refreshControl={<RefreshControl refreshing={isRefreshing} onRefresh={onRefresh}/>} showsVerticalScrollIndicator={false}>
        {isLoading ? (<View style={styles.centerContainer}>
            <ActivityIndicator size="large" color="#2563eb"/>
            <Text style={styles.loadingText}>Fetching your requests...</Text>
          </View>) : activeTab === 'services' ? (
        /* Service Bookings List */
        serviceRequests.length === 0 ? (<View style={styles.emptyCard}>
              <Ionicons name="document-text-outline" size={48} color="#94a3b8"/>
              <Text style={styles.emptyTitle}>No Service Bookings Found</Text>
              <Text style={styles.emptySub}>
                {phoneNumber
                ? `No bookings under ${phoneNumber}. Book a home service or store visit to get started.`
                : 'Enter your phone number above to look up your booking requests.'}
              </Text>
              <TouchableOpacity style={styles.bookNowBtn} onPress={() => navigation.navigate('ServiceBooking')}>
                <Text style={styles.bookNowBtnText}>Book a Service Now</Text>
              </TouchableOpacity>
            </View>) : (serviceRequests.map((req) => {
            const badge = getStatusBadge(req.status);
            const canChat = req.status === 'accepted' ||
                req.status === 'in_progress' ||
                req.status === 'completed';
            return (<View key={req.id} style={styles.card}>
                  {/* Top Bar */}
                  <View style={styles.cardTopRow}>
                    <View style={styles.typeBadge}>
                      <Ionicons name={req.service_type === 'home' ? 'home' : 'business'} size={14} color="#1e3a8a"/>
                      <Text style={styles.typeBadgeText}>
                        {req.service_type === 'home'
                    ? 'Home Doorstep'
                    : 'Store Visit'}
                      </Text>
                    </View>

                    <View style={[styles.statusBadge, { backgroundColor: badge.bg }]}>
                      <Ionicons name={badge.icon} size={14} color={badge.text}/>
                      <Text style={[styles.statusBadgeText, { color: badge.text }]}>
                        {badge.label}
                      </Text>
                    </View>
                  </View>

                  {/* ID & Date */}
                  <Text style={styles.reqNumber}>#{req.request_number}</Text>
                  <Text style={styles.dateTimeText}>
                    Slot: {req.preferred_date} • {req.preferred_time_slot}
                  </Text>

                  {/* Address or Device */}
                  {req.service_type === 'home' && req.address && (<View style={styles.addressBox}>
                      <Ionicons name="location-outline" size={14} color="#64748b"/>
                      <Text style={styles.addressText} numberOfLines={2}>
                        {req.address}
                      </Text>
                    </View>)}

                  {req.service_type === 'store' && req.device_type && (<Text style={styles.deviceText}>
                      Device: {req.device_type}{' '}
                      {req.device_brand ? `(${req.device_brand} ${req.device_model || ''})` : ''}
                    </Text>)}

                  {/* Problem Description */}
                  <Text style={styles.problemText} numberOfLines={2}>
                    <Text style={{ fontWeight: '700' }}>Issue: </Text>
                    {req.problem_description}
                  </Text>

                  {/* Notification Banner on Acceptance / Rejection */}
                  {req.status === 'accepted' && (<View style={styles.approvedBox}>
                      <Ionicons name="checkmark-circle" size={16} color="#15803d"/>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.approvedTitle}>Request Approved!</Text>
                        <Text style={styles.approvedSub}>
                          {req.assigned_to_name
                        ? `Assigned Technician: ${req.assigned_to_name}`
                        : 'Assigned to Gnapika Senior Technician.'}
                        </Text>
                      </View>
                    </View>)}

                  {req.status === 'rejected' && (<View style={styles.rejectedBox}>
                      <Ionicons name="alert-circle" size={16} color="#b91c1c"/>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.rejectedTitle}>Booking Rejected by Store</Text>
                        <Text style={styles.rejectedSub}>
                          Reason: {req.rejection_reason || 'Time slot unavailable or location out of service boundary.'}
                        </Text>
                      </View>
                    </View>)}

                  {/* Action Row */}
                  <View style={styles.cardActionRow}>
                    {canChat ? (<TouchableOpacity style={styles.chatBtn} onPress={() => navigation.navigate('ChatScreen', {
                        serviceRequestId: req.id,
                        requestNumber: req.request_number,
                        technicianName: req.assigned_to_name || 'Gnapika Support',
                    })}>
                        <Ionicons name="chatbubbles" size={16} color="#ffffff"/>
                        <Text style={styles.chatBtnText}>Open Live Chat</Text>
                      </TouchableOpacity>) : req.status === 'pending' ? (<View style={styles.pendingHint}>
                        <Ionicons name="hourglass-outline" size={14} color="#b45309"/>
                        <Text style={styles.pendingHintText}>
                          Awaiting team approval. You will be able to chat once accepted.
                        </Text>
                      </View>) : null}
                  </View>
                </View>);
        }))) : (
        /* Quotation Inquiries List */
        quotationRequests.length === 0 ? (<View style={styles.emptyCard}>
              <Ionicons name="file-tray-outline" size={48} color="#94a3b8"/>
              <Text style={styles.emptyTitle}>No Quotation Inquiries Found</Text>
              <Text style={styles.emptySub}>
                Submit your custom PC build specs or bulk hardware requirement to get a price quote.
              </Text>
              <TouchableOpacity style={[styles.bookNowBtn, { backgroundColor: '#7c3aed' }]} onPress={() => navigation.navigate('QuotationRequest')}>
                <Text style={styles.bookNowBtnText}>Request a Quote</Text>
              </TouchableOpacity>
            </View>) : (quotationRequests.map((q) => (<View key={q.id} style={styles.card}>
                <View style={styles.cardTopRow}>
                  <View style={[styles.typeBadge, { backgroundColor: '#f5f3ff' }]}>
                    <Ionicons name="document-text" size={14} color="#7c3aed"/>
                    <Text style={[styles.typeBadgeText, { color: '#7c3aed' }]}>
                      {q.item_type || 'Custom Quote'}
                    </Text>
                  </View>

                  <View style={[
                styles.statusBadge,
                {
                    backgroundColor: q.status === 'replied' ? '#dcfce7' : '#fef3c7',
                },
            ]}>
                    <Ionicons name={q.status === 'replied'
                ? 'checkmark-done-circle'
                : 'time'} size={14} color={q.status === 'replied' ? '#15803d' : '#b45309'}/>
                    <Text style={[
                styles.statusBadgeText,
                {
                    color: q.status === 'replied' ? '#15803d' : '#b45309',
                },
            ]}>
                      {q.status === 'replied' ? 'Replied by Owner' : 'Pending Owner Reply'}
                    </Text>
                  </View>
                </View>

                <Text style={styles.reqNumber}>#{q.request_number}</Text>
                <Text style={styles.dateTimeText}>
                  Budget: {q.budget_estimate || 'Not specified'} • Timeline: {q.urgency || 'Normal'}
                </Text>

                <Text style={styles.problemText}>
                  <Text style={{ fontWeight: '700' }}>Specs: </Text>
                  {q.requirements_description}
                </Text>

                {/* Owner Reply Box */}
                {q.status === 'replied' && (<View style={styles.ownerReplyBox}>
                    <Ionicons name="storefront" size={18} color="#7c3aed"/>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.ownerReplyTitle}>Owner's Official Response</Text>
                      {q.estimated_price && (<Text style={styles.ownerPriceEstimate}>
                          Estimated Price: ₹{q.estimated_price}
                        </Text>)}
                      <Text style={styles.ownerReplyNotes}>
                        {q.owner_reply_notes || 'Quotation generated. Please contact the store or visit us to finalize components.'}
                      </Text>
                    </View>
                  </View>)}
              </View>))))}
      </ScrollView>
    </View>);
};
const styles = StyleSheet.create({
    container: {
        flex: 1,
        backgroundColor: '#f8fafc',
    },
    header: {
        backgroundColor: '#1e3a8a',
        paddingTop: 48,
        paddingBottom: 12,
        paddingHorizontal: 16,
    },
    headerTitle: {
        fontSize: 20,
        fontWeight: '800',
        color: '#ffffff',
    },
    headerSub: {
        fontSize: 12,
        color: '#93c5fd',
        marginTop: 2,
        marginBottom: 12,
    },
    searchBar: {
        flexDirection: 'row',
        backgroundColor: '#ffffff',
        borderRadius: 10,
        alignItems: 'center',
        paddingHorizontal: 10,
        paddingVertical: 4,
        marginBottom: 12,
    },
    searchInput: {
        flex: 1,
        height: 38,
        fontSize: 13,
        color: '#0f172a',
        marginLeft: 6,
    },
    searchBtn: {
        backgroundColor: '#2563eb',
        paddingHorizontal: 12,
        paddingVertical: 6,
        borderRadius: 6,
    },
    searchBtnText: {
        color: '#ffffff',
        fontSize: 12,
        fontWeight: '700',
    },
    tabBar: {
        flexDirection: 'row',
        gap: 8,
    },
    tabBtn: {
        flex: 1,
        paddingVertical: 8,
        alignItems: 'center',
        borderBottomWidth: 2,
        borderBottomColor: 'transparent',
    },
    tabBtnActive: {
        borderBottomColor: '#ffffff',
    },
    tabBtnText: {
        fontSize: 13,
        fontWeight: '600',
        color: '#93c5fd',
    },
    tabBtnTextActive: {
        color: '#ffffff',
        fontWeight: '800',
    },
    scrollContent: {
        padding: 16,
        paddingBottom: 40,
    },
    centerContainer: {
        alignItems: 'center',
        justifyContent: 'center',
        paddingVertical: 60,
    },
    loadingText: {
        marginTop: 12,
        fontSize: 13,
        color: '#64748b',
    },
    emptyCard: {
        backgroundColor: '#ffffff',
        borderRadius: 16,
        padding: 24,
        alignItems: 'center',
        borderWidth: 1,
        borderColor: '#e2e8f0',
        marginTop: 20,
    },
    emptyTitle: {
        fontSize: 16,
        fontWeight: '800',
        color: '#0f172a',
        marginTop: 12,
    },
    emptySub: {
        fontSize: 12,
        color: '#64748b',
        textAlign: 'center',
        marginTop: 6,
        lineHeight: 18,
        marginBottom: 16,
    },
    bookNowBtn: {
        backgroundColor: '#2563eb',
        paddingHorizontal: 20,
        paddingVertical: 10,
        borderRadius: 10,
    },
    bookNowBtnText: {
        color: '#ffffff',
        fontSize: 13,
        fontWeight: '700',
    },
    card: {
        backgroundColor: '#ffffff',
        borderRadius: 14,
        padding: 14,
        borderWidth: 1,
        borderColor: '#e2e8f0',
        marginBottom: 14,
        shadowColor: '#000',
        shadowOpacity: 0.04,
        shadowRadius: 4,
        elevation: 1,
    },
    cardTopRow: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        marginBottom: 6,
    },
    typeBadge: {
        flexDirection: 'row',
        alignItems: 'center',
        backgroundColor: '#eff6ff',
        paddingHorizontal: 8,
        paddingVertical: 4,
        borderRadius: 6,
        gap: 4,
    },
    typeBadgeText: {
        fontSize: 11,
        fontWeight: '700',
        color: '#1e3a8a',
    },
    statusBadge: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: 8,
        paddingVertical: 4,
        borderRadius: 6,
        gap: 4,
    },
    statusBadgeText: {
        fontSize: 11,
        fontWeight: '700',
    },
    reqNumber: {
        fontSize: 16,
        fontWeight: '800',
        color: '#0f172a',
    },
    dateTimeText: {
        fontSize: 12,
        color: '#64748b',
        marginTop: 2,
        marginBottom: 6,
    },
    addressBox: {
        flexDirection: 'row',
        alignItems: 'center',
        backgroundColor: '#f8fafc',
        padding: 8,
        borderRadius: 8,
        marginBottom: 8,
        gap: 6,
    },
    addressText: {
        flex: 1,
        fontSize: 12,
        color: '#475569',
    },
    deviceText: {
        fontSize: 12,
        fontWeight: '600',
        color: '#334155',
        marginBottom: 6,
    },
    problemText: {
        fontSize: 13,
        color: '#475569',
        lineHeight: 18,
        marginBottom: 10,
    },
    approvedBox: {
        flexDirection: 'row',
        alignItems: 'center',
        backgroundColor: '#dcfce7',
        borderWidth: 1,
        borderColor: '#86efac',
        borderRadius: 8,
        padding: 8,
        gap: 8,
        marginBottom: 10,
    },
    approvedTitle: {
        fontSize: 12,
        fontWeight: '700',
        color: '#15803d',
    },
    approvedSub: {
        fontSize: 11,
        color: '#166534',
    },
    rejectedBox: {
        flexDirection: 'row',
        alignItems: 'center',
        backgroundColor: '#fee2e2',
        borderWidth: 1,
        borderColor: '#fca5a5',
        borderRadius: 8,
        padding: 8,
        gap: 8,
        marginBottom: 10,
    },
    rejectedTitle: {
        fontSize: 12,
        fontWeight: '700',
        color: '#b91c1c',
    },
    rejectedSub: {
        fontSize: 11,
        color: '#991b1b',
    },
    cardActionRow: {
        borderTopWidth: 1,
        borderTopColor: '#f1f5f9',
        paddingTop: 10,
        marginTop: 4,
    },
    chatBtn: {
        backgroundColor: '#2563eb',
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        paddingVertical: 10,
        borderRadius: 8,
        gap: 6,
    },
    chatBtnText: {
        color: '#ffffff',
        fontSize: 13,
        fontWeight: '700',
    },
    pendingHint: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        paddingVertical: 4,
    },
    pendingHintText: {
        fontSize: 11,
        color: '#b45309',
        flex: 1,
    },
    ownerReplyBox: {
        flexDirection: 'row',
        alignItems: 'flex-start',
        backgroundColor: '#f5f3ff',
        borderWidth: 1,
        borderColor: '#ddd6fe',
        borderRadius: 8,
        padding: 10,
        gap: 8,
        marginTop: 6,
    },
    ownerReplyTitle: {
        fontSize: 12,
        fontWeight: '800',
        color: '#6b21a8',
    },
    ownerPriceEstimate: {
        fontSize: 13,
        fontWeight: '800',
        color: '#15803d',
        marginTop: 2,
    },
    ownerReplyNotes: {
        fontSize: 12,
        color: '#475569',
        marginTop: 2,
        lineHeight: 16,
    },
});
