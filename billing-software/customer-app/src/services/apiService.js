import { getApiBaseUrl } from '../config/api';
/**
 * Uploads media file (image or audio voice note) to the backend
 * Backed by Cloudflare R2 or local storage
 */
export async function uploadMediaFile(uri, filename, mimeType) {
    const baseUrl = await getApiBaseUrl();
    const formData = new FormData();
    // Create form data object for React Native
    const fileObject = {
        uri,
        name: filename,
        type: mimeType,
    };
    formData.append('file', fileObject);
    const res = await fetch(`${baseUrl}/api/public/upload`, {
        method: 'POST',
        body: formData,
        headers: {
            Accept: 'application/json',
            // Note: Do not explicitly set Content-Type header so the boundary is auto-generated
        },
    });
    if (!res.ok) {
        const errorText = await res.text();
        throw new Error(`Upload failed (${res.status}): ${errorText}`);
    }
    const data = await res.json();
    if (!data.url) {
        throw new Error('Upload succeeded but no URL was returned');
    }
    // Ensure absolute URL if returned as relative path
    let fileUrl = data.url;
    if (fileUrl.startsWith('/')) {
        fileUrl = `${baseUrl}${fileUrl}`;
    }
    return fileUrl;
}
/**
 * Submits Home or Store service booking to Gnapika billing & service software
 */
export async function submitServiceBooking(payload) {
    const baseUrl = await getApiBaseUrl();
    const res = await fetch(`${baseUrl}/api/public/service-requests`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) {
        throw new Error(data.error || 'Failed to submit service booking');
    }
    return data;
}
/**
 * Fetches all service bookings for a customer's phone number
 */
export async function getCustomerBookings(phoneNumber) {
    const baseUrl = await getApiBaseUrl();
    const res = await fetch(`${baseUrl}/api/public/service-requests?phone=${encodeURIComponent(phoneNumber)}`);
    const data = await res.json();
    if (!res.ok) {
        throw new Error(data.error || 'Failed to fetch bookings');
    }
    return data.requests || [];
}
/**
 * Submits a quotation request directly to the store owner
 */
export async function submitQuotationRequest(payload) {
    const baseUrl = await getApiBaseUrl();
    const res = await fetch(`${baseUrl}/api/public/quotation-requests`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) {
        throw new Error(data.error || 'Failed to submit quotation request');
    }
    return data;
}
/**
 * Fetches quotation inquiries for customer's phone number
 */
export async function getCustomerQuotations(phoneNumber) {
    const baseUrl = await getApiBaseUrl();
    const res = await fetch(`${baseUrl}/api/public/quotation-requests?phone=${encodeURIComponent(phoneNumber)}`);
    const data = await res.json();
    if (!res.ok) {
        throw new Error(data.error || 'Failed to fetch quotation requests');
    }
    return data.requests || [];
}
/**
 * Fetches chat history for an accepted service request
 */
export async function getChatMessages(serviceRequestId) {
    const baseUrl = await getApiBaseUrl();
    const res = await fetch(`${baseUrl}/api/public/chat?service_request_id=${encodeURIComponent(serviceRequestId)}`);
    const data = await res.json();
    if (!res.ok) {
        throw new Error(data.error || 'Failed to fetch chat messages');
    }
    return data.messages || [];
}
/**
 * Sends a chat message with optional image or voice note
 */
export async function sendChatMessage(payload) {
    const baseUrl = await getApiBaseUrl();
    const res = await fetch(`${baseUrl}/api/public/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) {
        throw new Error(data.error || 'Failed to send message');
    }
    return data.message;
}
