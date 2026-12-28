'use client';
import { useState } from 'react';
import { ArrowRight, ArrowUpRight, Eye, EyeOff } from 'lucide-react';
import styles from './Login.module.css';
import { supabase } from '@/lib/supabase';
export default function LoginPage() {
    const [visible, setVisible] = useState(false);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    async function signIn(event) {
        event.preventDefault();
        if (loading)
            return;
        setLoading(true);
        setError('');
        const fields = new FormData(event.currentTarget);
        try {
            const result = await supabase.auth.signInWithPassword({
                email: String(fields.get('email') || '').trim(),
                password: String(fields.get('password') || ''),
            });
            if (result.error)
                throw result.error;
            const next = new URLSearchParams(window.location.search).get('next');
            window.location.assign(next === '/terminal' ? '/terminal' : '/dashboard');
        }
        catch (problem) {
            setError(problem instanceof Error ? problem.message : 'Could not sign in.');
            setLoading(false);
        }
    }
    return <div className={styles.shell}>
      <div className={styles.brandPanel}>
        <div className={styles.brand}><span className={styles.brandMark} aria-hidden="true">G</span>Gnapika Computer Shopee</div>
        <h2>Gnapika Desk</h2>
        <a href="/terminal" className={styles.register}>Open billing register <ArrowUpRight size={15}/></a>
      </div>
      <section className={styles.login}>
        <h1>Staff sign-in</h1>
        <form onSubmit={signIn}>
          <label>Email
            <input name="email" type="email" autoComplete="username" required />
          </label>
          <div>
            <label htmlFor="staff-password">Password</label>
            <div className={styles.password}>
              <input id="staff-password" name="password" type={visible ? 'text' : 'password'} autoComplete="current-password" required />
              <button type="button" aria-label={visible ? 'Hide password' : 'Show password'} onClick={() => setVisible(!visible)}>
                {visible ? <EyeOff size={18}/> : <Eye size={18}/>}
              </button>
            </div>
          </div>
          {error && <p role="alert" className={styles.error}>{error}</p>}
          <button type="submit" disabled={loading} className={styles.submit}>
            {loading ? 'Signing in…' : 'Sign in'} <ArrowRight size={17}/>
          </button>
        </form>
      </section>
    </div>;
}
