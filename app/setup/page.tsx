import { redirect } from 'next/navigation'
import { db } from '@/lib/db'
import { SetupForm } from './form'

export const metadata = { title: 'Set up Befound HRMS' }
export const dynamic = 'force-dynamic'

export default async function SetupPage() {
  if ((await db.user.count()) > 0) redirect('/login')
  return (
    <div className="auth">
      <div className="card">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/logo-black.png" alt="befound" />
        <h1 style={{ fontSize: 26, marginBottom: 6 }}>Create the first admin</h1>
        <p className="muted" style={{ marginTop: 0 }}>This page only works once. After that, admins add everyone else from the directory.</p>
        <SetupForm />
      </div>
    </div>
  )
}
