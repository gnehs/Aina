import { useEffect, useRef } from 'react'
import { useProjectSettings, useSettingsSection } from '../../state/router'

/**
 * Runs `reload` when a password manager closes. It lies over the page, so what the page listed from it may
 * be behind.
 */
export function useAfterPasswords(reload: () => void) {
  const mine = useSettingsSection() === 'secrets'
  const project = useProjectSettings()?.section === 'passwords'
  const open = mine || project
  const was = useRef(open)
  useEffect(() => {
    if (was.current && !open) reload()
    was.current = open
  }, [open, reload])
}
