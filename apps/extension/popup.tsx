// apps/extension/popup.tsx
//
// Plasmo popup entry for the browser extension — the default template
// shell (welcome panel + docs link) that ships while the production
// popup UI is built out. Kept minimal on purpose: no app imports, so the
// extension bundle never pulls in the web app's dependencies.
import { useState } from "react"

function IndexPopup() {
  const [data, setData] = useState("")

  return (
    <div
      style={{
        padding: 16
      }}>
      <h2>
        Welcome to your{" "}
        <a href="https://www.plasmo.com" target="_blank">
          Plasmo
        </a>{" "}
        Extension!
      </h2>
      <input onChange={(e) => setData(e.target.value)} value={data} />
      <a href="https://docs.plasmo.com" target="_blank">
        View Docs
      </a>
    </div>
  )
}

export default IndexPopup
