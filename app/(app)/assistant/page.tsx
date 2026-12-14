import { can, requireUser } from '@/lib/auth'
import { agentConfigured, getChat, listChats } from '@/lib/agent/agent'
import { Chat } from './chat'

export const metadata = { title: 'HR director' }

const IDEAS = {
  EMPLOYEE: [
    'How many days off have I booked this year?',
    'Book me a vacation from next Monday to Wednesday',
    'What does our handbook say about sick leave?',
  ],
  MANAGER: [
    'What needs my attention today?',
    'Onboard a new hire for my team',
    'Approve the pending time off from my reports',
    'Who is starting in the next two months?',
  ],
  ADMIN: [
    'Give me a people and payroll briefing for this week',
    'Onboard a new hire end to end, with an offer letter',
    'Get the open payroll cycle ready to approve',
    'Offboard someone and hand over their reports',
  ],
}

export default async function Assistant({ searchParams }: { searchParams: Promise<{ c?: string }> }) {
  const me = await requireUser()
  const { c } = await searchParams
  const [chats, current] = await Promise.all([listChats(me), c ? getChat(c, me) : null])
  const role = can(me, 'ADMIN') ? 'ADMIN' : can(me, 'MANAGER') ? 'MANAGER' : 'EMPLOYEE'
  return (
    <Chat
      key={current?.id ?? 'new'}
      ready={agentConfigured()}
      initial={current}
      chats={chats.map((x) => ({ id: x.id, title: x.title, waiting: Boolean(x.pending) }))}
      ideas={IDEAS[role]}
      firstName={me.name.split(' ')[0]}
    />
  )
}
