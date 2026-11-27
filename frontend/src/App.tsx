import { useEffect, useState } from 'react'

export default function App() {
  const [keySet, setKeySet] = useState<boolean | null>(null)
  useEffect(() => {
    fetch('/api/health')
      .then(r => r.json())
      .then(d => setKeySet(d.keyConfigured))
      .catch(() => setKeySet(false))
  }, [])
  return (
    <main>
      <h1>Voice-to-Message</h1>
      {keySet === false && <p>API key not set. Running in sample mode.</p>}
      {keySet === true && <p>API key detected.</p>}
    </main>
  )
}