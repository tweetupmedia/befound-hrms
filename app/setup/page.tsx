import { redirect } from 'next/navigation'
import { db } from '@/lib/db'
import { SetupForm } from './form'
import { AnimatedLogo } from '@/components/animated-logo'

export const metadata = { title: 'Set up Befound HRMS' }
export const dynamic = 'force-dynamic'

export default async function SetupPage() {
  if ((await db.user.count()) > 0) redirect('/login')
  return (
    <div className="auth">
      <div className="card">
        <AnimatedLogo />
        <h1 style={{ fontSize: 26, marginBottom: 6 }}>Create the first admin</h1>
        <p className="muted" style={{ marginTop: 0 }}>This page only works once. After that, admins add everyone else from the directory.</p>
        <SetupForm />
      </div>
    </div>
  )
}
