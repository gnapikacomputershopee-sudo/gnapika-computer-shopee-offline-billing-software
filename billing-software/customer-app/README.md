# Gnapika Customer Mobile App (React Native / Expo)

Cross-platform customer mobile application for **Gnapika Computer Shopee & Service Center**.

This mobile app allows customers to browse services, book doorstep home services or scheduled store visits, attach audio voice notes and problem photos, request custom PC/hardware quotations directly from the shop owner, track status changes in real-time, and chat live with technicians.

---

## 📱 App Screens & Features

### 1. Services Catalog (Home Screen)
- Interactive catalog of services offered by Gnapika Computer Shopee:
  - **Chip-Level Laptop Repair** (Motherboard, BGA, No-Display, Liquid Damage)
  - **Custom PC Assembly** (High-end Gaming rigs, CAD Workstations, Editing Rigs)
  - **Printer Servicing & 15-Min Toner Refill** (LaserJet, InkTank, Printhead)
  - **SSD & RAM 30-Min Fast Speed Boost** (with zero data loss cloning)
  - **CCTV & Office Networking** (HD & IP cameras, DVR phone streaming)
  - **HDD / SSD Clean Lab Data Recovery**
  - **Corporate Annual Maintenance Contracts (AMC)**
- Quick action buttons & store contact (Direct Phone, WhatsApp, Timings).
- In-App Settings cog to switch backend API URL seamlessly across Wi-Fi networks.

### 2. Service Booking (Home vs Store)
- **Segmented Dual Tab**:
  - **Home Doorstep Service**:
    - Name, Phone, Alternative Phone, Full Doorstep Address with Landmark.
    - Available Date & Time Slot (Morning, Afternoon, Evening).
    - Problem description text.
    - **Voice Note Recording**: High-quality microphone recording with live timer, playback preview, and re-record/delete.
    - **Problem Photos**: Multi-photo camera/gallery upload (up to 4 images).
  - **Store Visit Booking**:
    - Name, Phone, Device Type (Laptop, PC, Printer, CCTV, etc.), Brand & Model.
    - Problem description with Voice Note and Photos.
    - Scheduled arrival date and store time slot.
- Submitting automatically synchronizes customer profile and generates a unique request ID (e.g. `HSR-2611-4821` / `SSR-2611-3819`).

### 3. Custom Quotation Request
- Designed specifically for custom PC builds, bulk hardware, and institutional inquiries.
- Sent **directly to the store owner's dashboard**.
- Fields: Name, Phone, Email, Company Name, Category, Hardware Specs, Budget Target, Urgency, Reference Photos.
- Owner can review and reply with estimated price and components breakdown.

### 4. Track Status & Notifications
- Enter or auto-detect mobile number to list all customer's bookings and quotation inquiries.
- Live status indicators:
  - `Pending Review`: Awaiting shop team review.
  - `Accepted & Assigned`: Shows assigned technician name.
  - `Request Rejected`: Displays exact rejection reason from the store team.
  - `In Progress` & `Completed`.
- Quotations section displays official owner replies and pricing estimates.

### 5. Live Technician & Owner Chat
- Unlocked automatically once a booking is accepted.
- Real-time two-way messaging between customer and technician/owner.
- **Photo Sharing**: Customers and technicians can snap photos of repaired parts or computer screens and send directly in chat.
- Live polling ensures immediate delivery.

---

## 🚀 Quick Start (Development)

### 1. Install Dependencies
```bash
cd customer-app
npm install
```

### 2. Start Expo Development Server
```bash
npm start
```
- Open the **Expo Go** app on your Android or iPhone and scan the QR code.
- Or press `w` to preview in your web browser.

---

## 📦 How to Build the Android `.apk` File

### Method 1: Cloud Build with EAS (Easiest - No Android Studio Required)
1. Install EAS CLI globally (if not already installed):
   ```bash
   npm install -g eas-cli
   ```
2. Log in or create a free Expo account:
   ```bash
   eas login
   ```
3. Run the APK build command:
   ```bash
   npx eas-cli build -p android --profile preview
   ```
4. EAS builds the `.apk` in the cloud and provides a direct QR code and download link to install the `.apk` on any Android device!

### Method 2: Local Build with Android Studio
1. Generate native Android project:
   ```bash
   npx expo prebuild
   ```
2. Navigate to `android/` and build the APK:
   ```bash
   cd android
   ./gradlew assembleRelease
   ```
3. Your installable `.apk` file will be generated at:
   `android/app/build/outputs/apk/release/app-release.apk`

---

## 🌐 Connecting to the Main Software & Cloudflare Storage

### Backend Server Configuration
- By default, the app is preconfigured to connect to your LAN IP (`http://192.168.1.171:3000`).
- If your computer's IP changes or you deploy to production:
  1. Open the app.
  2. Tap the **Settings** icon (top right of Home Screen).
  3. Enter your computer's local IP or domain (e.g. `http://192.168.1.100:3000` or `https://billing.gnapikacomputers.com`).
  4. Tap **Save Server URL**.

### Storage Configuration (Cloudflare R2)
- Audio voice notes and problem images are automatically sent to `/api/public/upload`.
- When `CLOUDFLARE_R2_ACCOUNT_ID`, `CLOUDFLARE_R2_ACCESS_KEY_ID`, `CLOUDFLARE_R2_SECRET_ACCESS_KEY`, `CLOUDFLARE_R2_BUCKET_NAME` are set in `.env`, uploads are stored in Cloudflare R2 bucket.
- If not yet configured, the system automatically falls back to local server storage at `public/uploads/` so everything works without configuration interruptions.
