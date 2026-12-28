// app/auth/layout.tsx
import { redirect } from 'next/navigation';
import { getSession } from '@/lib/auth';
export default async function AuthLayout({ children }) {
    const { user } = await getSession();
    // If user is already logged in, redirect to dashboard
    if (user) {
        redirect('/dashboard');
    }
    return (<div className="min-h-screen bg-[#eef4ee] flex items-center justify-center p-3 sm:p-8">
      {children}
    </div>);
}
