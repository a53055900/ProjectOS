export function switchLocalWorkspace(
  name: string,
  currentName: string,
  storageKey: string,
  writeSelection: (key: string, value: string) => void,
  reload: () => void,
): boolean {
  if (name === currentName) return false
  writeSelection(storageKey, name)
  reload()
  return true
}
