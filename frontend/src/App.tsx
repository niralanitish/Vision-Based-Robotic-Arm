import { lazy, Suspense, useEffect, useState } from 'react'
import { Dashboard, QuickControls } from './Dashboard'
import { CameraActiveNotice } from './components/vision/VisionPanels'
import { AutomationNotice } from './components/autonomous/AutomationPanels'
import { BackendStatus, useBackendConnection } from './components/BackendStatus'
import { Icon, type IconName } from './components/Icon'
import { Badge, Panel } from './components/Panel'
import { plannedModules } from './modules'

import { RobotProvider } from './robotics/RobotProvider'
import { AutomationProvider } from './robotics/automation/AutomationProvider'
import { ActiveAutomation } from './components/teach/ExecutionPanels'
import { TaskDataProvider } from './robotics/automation/TaskDataProvider'
import { PendingHistoryNotice } from './components/tasks/TaskSummary'
import { ConveyorProvider } from './robotics/conveyor/ConveyorProvider'
import { ConveyorRunningNotice } from './components/conveyor/ConveyorStatus'
import { CommandProvider } from './robotics/commands/CommandProvider'
import { AutonomousProvider } from './robotics/autonomous/AutonomousProvider'

const SimulatorPage = lazy(() => import('./pages/SimulatorPage').then((module) => ({ default: module.SimulatorPage })))
const ManualControlPage = lazy(() => import('./pages/ManualControlPage').then((module) => ({ default: module.ManualControlPage })))
const TeachRepeatPage = lazy(() => import('./pages/TeachRepeatPage').then((module) => ({ default: module.TeachRepeatPage })))
const TaskLibraryPage = lazy(() => import('./pages/TaskLibraryPage').then((module) => ({ default: module.TaskLibraryPage })))
const ConveyorControlPage = lazy(() => import('./pages/ConveyorControlPage').then((module) => ({ default: module.ConveyorControlPage })))
const AIControlPage = lazy(() => import('./pages/AIControlPage').then((module) => ({ default: module.AIControlPage })))
const LiveCameraPage = lazy(() => import('./pages/LiveCameraPage').then((module) => ({ default: module.LiveCameraPage })))
const AutonomousPage = lazy(() => import('./pages/AutonomousPage').then((module) => ({ default: module.AutonomousPage })))
const AnalyticsPage = lazy(() => import('./pages/AnalyticsPage').then((module) => ({ default: module.AnalyticsPage })))
const HardwareSettingsPage = lazy(() => import('./pages/HardwareSettingsPage').then((module) => ({ default: module.HardwareSettingsPage })))

const navigation = [
  { id: 'dashboard', title: 'Dashboard' },
  { id: 'manual-control', title: 'Manual Control' },
  { id: 'teach-repeat', title: 'Teach & Repeat' },
  { id: 'ai-control', title: 'AI Control' },
  { id: 'simulator', title: '3D Simulator' },
  ...plannedModules.slice(0, 1),
  { id: 'conveyor-control', title: 'Conveyor Control' },
  { id: 'autonomous', title: 'Autonomous Simulation' },
  { id: 'task-library', title: 'Task Library' },
  ...plannedModules.slice(1),
]
const navIcons: Record<string, IconName> = {
  dashboard: 'dashboard',
  'manual-control': 'manual',
  'teach-repeat': 'teach',
  'ai-control': 'ai',
  simulator: 'cube',
  'live-camera': 'camera',
  'conveyor-control': 'conveyor',
  'task-library': 'tasks',
  analytics: 'chart',
  autonomous: 'conveyor',
  settings: 'settings',
}

function currentPage() {
  return window.location.hash.slice(1) || 'dashboard'
}

function initialTheme(): 'dark' | 'light' {
  try {
    return localStorage.getItem('robotic-arm-theme') === 'light' ? 'light' : 'dark'
  } catch {
    return 'dark'
  }
}

export function App() {
  return <RobotProvider><ConveyorProvider><AutomationProvider><AutonomousProvider><Console /></AutonomousProvider></AutomationProvider></ConveyorProvider></RobotProvider>
}

function Console() {
  const [page, setPage] = useState(currentPage)
  const [theme, setTheme] = useState(initialTheme)
  const [menuOpen, setMenuOpen] = useState(false)
  const backend = useBackendConnection()

  useEffect(() => {
    function updatePage() {
      setPage(currentPage())
      setMenuOpen(false)
    }

    window.addEventListener('hashchange', updatePage)
    return () => window.removeEventListener('hashchange', updatePage)
  }, [])

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'light' ? '#eaf0f5' : '#0d1420')
    try {
      localStorage.setItem('robotic-arm-theme', theme)
    } catch {
      // Theme changes still apply when browser storage is unavailable.
    }
  }, [theme])

  const module = plannedModules.find((entry) => entry.id === page)
  const simulator = page === 'simulator'
  const manual = page === 'manual-control'
  const teach = page === 'teach-repeat'
  const library = page === 'task-library'
  const conveyor = page === 'conveyor-control'
  const ai = page === 'ai-control'
  const activePage = navigation.some((entry) => entry.id === page) ? page : 'dashboard'
  const nextTheme = theme === 'dark' ? 'light' : 'dark'

  return (
    <TaskDataProvider online={backend.connection === 'Connected'}><CommandProvider><div className="shell">
      <a className="skip-link" href="#main-content" onClick={(event) => {
        event.preventDefault()
        document.getElementById('main-content')?.focus()
      }}>Skip to content</a>
      <header className="topbar">
        <div className="identity">
          <button className="icon-button menu-toggle" type="button" aria-label="Toggle navigation"
            aria-expanded={menuOpen} aria-controls="sidebar" onClick={() => setMenuOpen(!menuOpen)}>
            <Icon name={menuOpen ? 'cross' : 'menu'} />
          </button>
          <a className="brand" href="#dashboard" onClick={() => setMenuOpen(false)}>
            <span className="brand-icon"><Icon name="robot" size={23} /></span>
            <span>Robotic Arm Console</span>
          </a>
        </div>
        <div className="topbar-actions">
          <div className="connection-tools">
            <Badge tone="accent"><Icon name="cube" size={15} /><span>Simulation mode</span></Badge>
            <BackendStatus {...backend} />
          </div>
          <button className="icon-button" type="button" title={`Switch to ${nextTheme} theme`}
            aria-label={`Switch to ${nextTheme} theme`} onClick={() => setTheme(nextTheme)}>
            <Icon name={theme === 'dark' ? 'sun' : 'moon'} />
          </button>
        </div>
      </header>

      <aside className={`sidebar${menuOpen ? ' is-open' : ''}`} id="sidebar">
        <nav aria-label="Main navigation">
          {navigation.map(({ id, title }) => (
            <a key={id} href={`#${id}`} aria-current={activePage === id ? 'page' : undefined} onClick={() => setMenuOpen(false)}>
              <Icon name={navIcons[id]} size={19} /><span>{title}</span>
            </a>
          ))}
        </nav>
      </aside>

      <main id="main-content" tabIndex={-1}>
        <header className="page-header">
          <div>
            <h1>{activePage === 'dashboard' ? 'Automation Dashboard' : navigation.find((entry) => entry.id === activePage)?.title}</h1>
            <p>Vision-Based Robotic Arm for AI-Powered Automation</p>
          </div>
          {activePage === 'dashboard' && <QuickControls />}
        </header>
        <ActiveAutomation />
        {!conveyor && <ConveyorRunningNotice />}
        <PendingHistoryNotice />
        {activePage !== 'live-camera' && <CameraActiveNotice />}
        {activePage !== 'autonomous' && <AutomationNotice />}
        {activePage === 'live-camera' ? <Suspense fallback={<p role="status">Loading computer vision…</p>}>
          <LiveCameraPage />
        </Suspense> : activePage === 'autonomous' ? <Suspense fallback={<p role="status">Loading autonomous workspace…</p>}>
          <AutonomousPage theme={theme} />
        </Suspense> : activePage === 'settings' ? <Suspense fallback={<p role="status">Loading hardware configuration…</p>}>
          <HardwareSettingsPage />
        </Suspense> : activePage === 'analytics' ? <Suspense fallback={<p role="status">Loading analytics…</p>}>
          <AnalyticsPage />
        </Suspense> : ai ? <Suspense fallback={<p role="status">Loading AI Control…</p>}>
          <AIControlPage theme={theme} />
        </Suspense> : conveyor ? <Suspense fallback={<p role="status">Loading conveyor workspace…</p>}>
          <ConveyorControlPage theme={theme} />
        </Suspense> : library ? <Suspense fallback={<p role="status">Loading Task Library…</p>}>
          <TaskLibraryPage />
        </Suspense> : teach ? <Suspense fallback={<p role="status">Loading automation workspace…</p>}>
          <TeachRepeatPage theme={theme} backend={backend.connection ?? 'Checking'} />
        </Suspense> : manual ? <Suspense fallback={<p role="status">Loading manual controls…</p>}>
          <ManualControlPage theme={theme} backend={backend.connection ?? 'Checking'} />
        </Suspense> : simulator ? <Suspense fallback={<p role="status">Loading simulator…</p>}>
          <SimulatorPage theme={theme} />
        </Suspense> : module ? (
          <Panel title="Planned feature" icon={navIcons[activePage]}>
            <p className="placeholder-copy">{module.description}</p>
          </Panel>
        ) : <Dashboard events={backend.events} theme={theme} />}
      </main>
    </div></CommandProvider></TaskDataProvider>
  )
}
