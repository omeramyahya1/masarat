import AppShell from '@masarat/ui/components/AppShell'
import OpsWorkspace from './components/ops/OpsWorkspace'

function App(): React.JSX.Element {
  return (
    <AppShell kind="ops" version={__APP_VERSION__}>
      {() => <OpsWorkspace />}
    </AppShell>
  )
}

export default App
