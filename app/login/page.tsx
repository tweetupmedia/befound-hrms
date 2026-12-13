import { redirect } from 'next/navigation'
import { getUser } from '@/lib/auth'
import { LoginForm } from './form'

export const metadata = { title: 'Sign in' }

export default async function LoginPage() {
  if (await getUser()) redirect('/')
  return (
    <div className="auth">
      <div className="card">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/logo-black.png" alt="befound" />
        <h1 style={{ fontSize: 26, marginBottom: 6 }}>Sign in</h1>
        <p className="muted" style={{ marginTop: 0 }}>Use your Befound work account.</p>
        <LoginForm />
      </div>
    </div>
  )
}
