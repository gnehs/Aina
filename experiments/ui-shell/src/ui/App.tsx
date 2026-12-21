import { useRoute } from "../state/router"
import { LoginPage } from "./LoginPage"
import { Shell } from "./Shell"
import { Toasts } from "./Toasts"

export function App() {
  const route = useRoute()
  return (
    <>
      {route.name === "login" ? <LoginPage token={route.token} /> : <Shell route={route} />}
      <Toasts />
    </>
  )
}
