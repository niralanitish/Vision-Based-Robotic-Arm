import { useState } from 'react'
import { SimulatorQuickControls } from '../components/simulator/JointControls'
import { WorkspaceAnalysis } from '../components/simulator/WorkspaceAnalysis'
import { CartesianWorkspace } from '../components/cartesian/CartesianWorkspace'
import '../cartesian.css'
import { defaultPlatform } from '../robotics/workspace'

export function SimulatorPage({ theme }: { theme: 'dark' | 'light' }) {
  const [platform, setPlatform] = useState(defaultPlatform)

  return (
    <>
      <SimulatorQuickControls />
      <CartesianWorkspace theme={theme} platform={platform} />
      <WorkspaceAnalysis platform={platform} setPlatform={setPlatform} />
    </>
  )
}
