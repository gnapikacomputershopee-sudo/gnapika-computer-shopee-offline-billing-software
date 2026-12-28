import React, { useState, useEffect } from 'react';
import { View, Text, ScrollView, TouchableOpacity, StyleSheet, Linking, Modal, TextInput, Alert, } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { getApiBaseUrl, setApiBaseUrl, DEFAULT_API_URL } from '../config/api';
const SERVICES_CATALOG = [
    {
        id: 'laptop-chip',
        icon: 'hardware-chip-outline',
        title: 'Chip-Level Laptop Repair',
        badge: 'Specialized',
        desc: 'Motherboard level repair, no-display troubleshooting, short circuit diagnosis, water damage revival & screen replacement.',
        priceFrom: '₹499',
    },
    {
        id: 'custom-pc',
        icon: 'desktop-outline',
        title: 'Custom PC Assembly',
        badge: 'Popular',
        desc: 'High-performance Gaming rigs, Architecture CAD workstations, Video editing setups with custom cable management.',
        priceFrom: 'Free Consultation',
    },
    {
        id: 'printer-service',
        icon: 'print-outline',
        title: 'Printer Repair & Toner Refill',
        badge: 'Same Day',
        desc: 'HP, Epson, Canon printer servicing, printhead unclogging, paper jam fixes, and express 15-minute toner cartridge refills.',
        priceFrom: '₹250',
    },
    {
        id: 'ssd-ram-upgrade',
        icon: 'speedometer-outline',
        title: 'SSD & RAM Upgrades',
        badge: '30-Min Fast',
        desc: 'Transform slow laptops into lightning-fast machines with NVMe SSDs and RAM upgrades with zero data loss OS cloning.',
        priceFrom: '₹1,200',
    },
    {
        id: 'cctv-networking',
        icon: 'videocam-outline',
        title: 'CCTV & Office Networking',
        badge: 'On-Site',
        desc: 'Complete HD & IP security camera installation, DVR/NVR cloud setup for phone viewing, structured LAN cabling.',
        priceFrom: '₹1,500',
    },
    {
        id: 'data-recovery',
        icon: 'save-outline',
        title: 'HDD & SSD Data Recovery',
        badge: 'Clean Lab',
        desc: 'Recover precious photos, documents, and business accounts from corrupted hard disks, accidental formats, and dead drives.',
        priceFrom: '₹999',
    },
    {
        id: 'amc-maintenance',
        icon: 'shield-checkmark-outline',
        title: 'Annual Maintenance (AMC)',
        badge: 'Business',
        desc: 'Comprehensive IT infrastructure maintenance contracts for offices, schools, hospitals, and commercial businesses.',
        priceFrom: 'Custom Quote',
    },
];
export const HomeScreen = ({ navigation }) => {
    const [configModalVisible, setConfigModalVisible] = useState(false);
    const [currentApiUrl, setCurrentApiUrl] = useState(DEFAULT_API_URL);
    const [inputUrl, setInputUrl] = useState('');
    useEffect(() => {
        getApiBaseUrl().then((url) => {
            setCurrentApiUrl(url);
            setInputUrl(url);
        });
    }, []);
    async function handleSaveConfig() {
        if (!inputUrl.trim())
            return;
        await setApiBaseUrl(inputUrl.trim());
        setCurrentApiUrl(inputUrl.trim());
        setConfigModalVisible(false);
        Alert.alert('Server Connected', `Backend API URL updated to:\n${inputUrl.trim()}`);
    }
    function openWhatsApp() {
        Linking.openURL('https://wa.me/919494905908?text=Hello%20Gnapika%20Computers,%20I%20need%20assistance%20with%20my%20computer.');
    }
    function callStore() {
        Linking.openURL('tel:9494905908');
    }
    return (<View style={styles.container}>
      {/* Header */}
      <View style={styles.header}>
        <View>
          <Text style={styles.brandSubtitle}>WELCOME TO</Text>
          <Text style={styles.brandTitle}>Gnapika Computer Shopee</Text>
        </View>
        <TouchableOpacity style={styles.settingsIconBtn} onPress={() => setConfigModalVisible(true)}>
          <Ionicons name="settings-outline" size={22} color="#ffffff"/>
        </TouchableOpacity>
      </View>

      <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
        {/* Hero Card */}
        <View style={styles.heroCard}>
          <View style={styles.heroBadge}>
            <Ionicons name="shield-checkmark" size={14} color="#16a34a"/>
            <Text style={styles.heroBadgeText}>Certified IT Hardware & Chip Experts</Text>
          </View>
          <Text style={styles.heroTitle}>Need Computer Repairs or Custom Upgrades?</Text>
          <Text style={styles.heroDesc}>
            Book doorstep home service or schedule a store visit. Voice notes & photos supported for fast quotes!
          </Text>

          {/* Quick Action Buttons */}
          <View style={styles.heroActionGrid}>
            <TouchableOpacity style={[styles.heroActionBtn, { backgroundColor: '#2563eb' }]} onPress={() => navigation.navigate('ServiceBooking', { tab: 'home' })}>
              <Ionicons name="home" size={20} color="#ffffff"/>
              <Text style={styles.heroActionText}>Home Service</Text>
            </TouchableOpacity>

            <TouchableOpacity style={[styles.heroActionBtn, { backgroundColor: '#0284c7' }]} onPress={() => navigation.navigate('ServiceBooking', { tab: 'store' })}>
              <Ionicons name="business" size={20} color="#ffffff"/>
              <Text style={styles.heroActionText}>Store Visit</Text>
            </TouchableOpacity>

            <TouchableOpacity style={[styles.heroActionBtn, { backgroundColor: '#7c3aed' }]} onPress={() => navigation.navigate('QuotationRequest')}>
              <Ionicons name="document-text" size={20} color="#ffffff"/>
              <Text style={styles.heroActionText}>Get Quotation</Text>
            </TouchableOpacity>

            <TouchableOpacity style={[styles.heroActionBtn, { backgroundColor: '#059669' }]} onPress={() => navigation.navigate('TrackStatus')}>
              <Ionicons name="chatbubbles" size={20} color="#ffffff"/>
              <Text style={styles.heroActionText}>Track & Chat</Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* Contact Strip */}
        <View style={styles.contactBar}>
          <TouchableOpacity style={styles.contactItem} onPress={callStore}>
            <Ionicons name="call" size={18} color="#2563eb"/>
            <Text style={styles.contactText}>Call Store</Text>
          </TouchableOpacity>
          <View style={styles.contactDivider}/>
          <TouchableOpacity style={styles.contactItem} onPress={openWhatsApp}>
            <Ionicons name="logo-whatsapp" size={18} color="#16a34a"/>
            <Text style={[styles.contactText, { color: '#16a34a' }]}>WhatsApp Us</Text>
          </TouchableOpacity>
          <View style={styles.contactDivider}/>
          <View style={styles.contactItem}>
            <Ionicons name="time" size={18} color="#64748b"/>
            <Text style={[styles.contactText, { color: '#64748b' }]}>10 AM - 8:30 PM</Text>
          </View>
        </View>

        {/* Services Section Header */}
        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>Our Repair & IT Services</Text>
          <Text style={styles.sectionSubtitle}>Select any service to book directly</Text>
        </View>

        {/* Services Cards */}
        {SERVICES_CATALOG.map((srv) => (<TouchableOpacity key={srv.id} style={styles.serviceCard} onPress={() => navigation.navigate('ServiceBooking', { defaultService: srv.title })} activeOpacity={0.7}>
            <View style={styles.serviceIconContainer}>
              <Ionicons name={srv.icon} size={28} color="#2563eb"/>
            </View>
            <View style={styles.serviceDetails}>
              <View style={styles.serviceTopRow}>
                <Text style={styles.serviceCardTitle}>{srv.title}</Text>
                <View style={styles.pillBadge}>
                  <Text style={styles.pillBadgeText}>{srv.badge}</Text>
                </View>
              </View>
              <Text style={styles.serviceCardDesc}>{srv.desc}</Text>
              <View style={styles.serviceBottomRow}>
                <Text style={styles.servicePriceLabel}>Starts from: <Text style={styles.servicePriceValue}>{srv.priceFrom}</Text></Text>
                <View style={styles.bookNowPill}>
                  <Text style={styles.bookNowText}>Book Now</Text>
                  <Ionicons name="arrow-forward" size={14} color="#2563eb"/>
                </View>
              </View>
            </View>
          </TouchableOpacity>))}

        {/* Footer Info */}
        <View style={styles.footerBox}>
          <Text style={styles.footerBrand}>Gnapika Computer Shopee</Text>
          <Text style={styles.footerText}>Complete Laptop, Desktop, Printer & CCTV Solutions</Text>
          <Text style={styles.footerSub}>Connected to Gnapika Unified Billing & Service Cloud</Text>
        </View>
      </ScrollView>

      {/* Backend API Configuration Modal */}
      <Modal visible={configModalVisible} animationType="fade" transparent>
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Backend Server Settings</Text>
            <Text style={styles.modalSub}>
              Enter the IP/Host where your Gnapika billing software is running:
            </Text>

            <TextInput style={styles.modalInput} value={inputUrl} onChangeText={setInputUrl} placeholder="e.g. http://192.168.1.171:3000" autoCapitalize="none" autoCorrect={false}/>

            <View style={styles.modalBtnRow}>
              <TouchableOpacity style={[styles.modalBtn, { backgroundColor: '#f1f5f9' }]} onPress={() => setConfigModalVisible(false)}>
                <Text style={{ color: '#475569', fontWeight: '600' }}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.modalBtn, { backgroundColor: '#2563eb' }]} onPress={handleSaveConfig}>
                <Text style={{ color: '#ffffff', fontWeight: '700' }}>Save Server URL</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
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
        paddingBottom: 20,
        paddingHorizontal: 16,
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
    },
    brandSubtitle: {
        fontSize: 11,
        color: '#93c5fd',
        letterSpacing: 1.5,
        fontWeight: '700',
    },
    brandTitle: {
        fontSize: 20,
        fontWeight: '800',
        color: '#ffffff',
    },
    settingsIconBtn: {
        padding: 8,
        backgroundColor: 'rgba(255,255,255,0.15)',
        borderRadius: 20,
    },
    scrollContent: {
        padding: 16,
    },
    heroCard: {
        backgroundColor: '#ffffff',
        borderRadius: 16,
        padding: 16,
        borderWidth: 1,
        borderColor: '#e2e8f0',
        shadowColor: '#000',
        shadowOpacity: 0.05,
        shadowRadius: 8,
        elevation: 2,
        marginBottom: 16,
    },
    heroBadge: {
        flexDirection: 'row',
        alignItems: 'center',
        alignSelf: 'flex-start',
        backgroundColor: '#dcfce7',
        paddingHorizontal: 8,
        paddingVertical: 4,
        borderRadius: 20,
        marginBottom: 8,
    },
    heroBadgeText: {
        fontSize: 11,
        fontWeight: '700',
        color: '#15803d',
        marginLeft: 4,
    },
    heroTitle: {
        fontSize: 18,
        fontWeight: '800',
        color: '#0f172a',
        lineHeight: 24,
        marginBottom: 6,
    },
    heroDesc: {
        fontSize: 13,
        color: '#64748b',
        lineHeight: 18,
        marginBottom: 16,
    },
    heroActionGrid: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: 8,
    },
    heroActionBtn: {
        flexBasis: '48%',
        flexGrow: 1,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        paddingVertical: 12,
        borderRadius: 10,
        gap: 6,
    },
    heroActionText: {
        color: '#ffffff',
        fontSize: 13,
        fontWeight: '700',
    },
    contactBar: {
        backgroundColor: '#ffffff',
        borderRadius: 12,
        borderWidth: 1,
        borderColor: '#e2e8f0',
        flexDirection: 'row',
        paddingVertical: 12,
        paddingHorizontal: 8,
        alignItems: 'center',
        justifyContent: 'space-around',
        marginBottom: 20,
    },
    contactItem: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
    },
    contactText: {
        fontSize: 12,
        fontWeight: '700',
        color: '#2563eb',
    },
    contactDivider: {
        width: 1,
        height: 20,
        backgroundColor: '#e2e8f0',
    },
    sectionHeader: {
        marginBottom: 12,
    },
    sectionTitle: {
        fontSize: 18,
        fontWeight: '800',
        color: '#0f172a',
    },
    sectionSubtitle: {
        fontSize: 12,
        color: '#64748b',
        marginTop: 2,
    },
    serviceCard: {
        backgroundColor: '#ffffff',
        borderRadius: 14,
        padding: 14,
        borderWidth: 1,
        borderColor: '#e2e8f0',
        marginBottom: 12,
        flexDirection: 'row',
        alignItems: 'flex-start',
    },
    serviceIconContainer: {
        width: 48,
        height: 48,
        borderRadius: 12,
        backgroundColor: '#eff6ff',
        alignItems: 'center',
        justifyContent: 'center',
        marginRight: 12,
    },
    serviceDetails: {
        flex: 1,
    },
    serviceTopRow: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        marginBottom: 4,
    },
    serviceCardTitle: {
        fontSize: 15,
        fontWeight: '700',
        color: '#1e293b',
        flex: 1,
    },
    pillBadge: {
        backgroundColor: '#e0f2fe',
        paddingHorizontal: 6,
        paddingVertical: 2,
        borderRadius: 6,
        marginLeft: 6,
    },
    pillBadgeText: {
        fontSize: 10,
        fontWeight: '700',
        color: '#0369a1',
    },
    serviceCardDesc: {
        fontSize: 12,
        color: '#64748b',
        lineHeight: 16,
        marginBottom: 8,
    },
    serviceBottomRow: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        borderTopWidth: 1,
        borderTopColor: '#f1f5f9',
        paddingTop: 8,
    },
    servicePriceLabel: {
        fontSize: 11,
        color: '#64748b',
    },
    servicePriceValue: {
        fontSize: 12,
        fontWeight: '700',
        color: '#16a34a',
    },
    bookNowPill: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
    },
    bookNowText: {
        fontSize: 12,
        fontWeight: '700',
        color: '#2563eb',
    },
    footerBox: {
        marginTop: 16,
        marginBottom: 32,
        alignItems: 'center',
        padding: 16,
        backgroundColor: '#f1f5f9',
        borderRadius: 12,
    },
    footerBrand: {
        fontSize: 14,
        fontWeight: '800',
        color: '#1e3a8a',
    },
    footerText: {
        fontSize: 12,
        color: '#64748b',
        marginTop: 2,
        textAlign: 'center',
    },
    footerSub: {
        fontSize: 11,
        color: '#94a3b8',
        marginTop: 6,
    },
    modalOverlay: {
        flex: 1,
        backgroundColor: 'rgba(0,0,0,0.5)',
        justifyContent: 'center',
        alignItems: 'center',
        padding: 20,
    },
    modalCard: {
        width: '100%',
        backgroundColor: '#ffffff',
        borderRadius: 16,
        padding: 20,
        elevation: 5,
    },
    modalTitle: {
        fontSize: 18,
        fontWeight: '800',
        color: '#0f172a',
        marginBottom: 6,
    },
    modalSub: {
        fontSize: 13,
        color: '#64748b',
        marginBottom: 14,
        lineHeight: 18,
    },
    modalInput: {
        borderWidth: 1,
        borderColor: '#cbd5e1',
        borderRadius: 10,
        paddingHorizontal: 12,
        paddingVertical: 10,
        fontSize: 14,
        color: '#0f172a',
        marginBottom: 16,
    },
    modalBtnRow: {
        flexDirection: 'row',
        justifyContent: 'flex-end',
        gap: 10,
    },
    modalBtn: {
        paddingVertical: 10,
        paddingHorizontal: 16,
        borderRadius: 8,
    },
});
