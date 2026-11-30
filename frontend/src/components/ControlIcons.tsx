/**
 * One consistent icon set: lucide-react. Icon-only buttons keep aria-labels.
 * (UI-only change; no pipeline changes.)
 */
import {
  Check,
  CircleAlert,
  Mic,
  Play,
  RefreshCw,
  RotateCcw,
  Square,
  Volume2,
  X,
} from 'lucide-react'

const SIZE = 34

export function MicIcon() {
  return <Mic size={SIZE + 8} strokeWidth={2.2} aria-hidden="true" />
}

export function CheckIcon() {
  return <Check size={SIZE} strokeWidth={2.8} aria-hidden="true" />
}

export function CloseIcon() {
  return <X size={SIZE} strokeWidth={2.8} aria-hidden="true" />
}

export function RetryIcon() {
  return <RotateCcw size={SIZE} strokeWidth={2.4} aria-hidden="true" />
}

export function WarningIcon() {
  return <CircleAlert size={26} strokeWidth={2.4} aria-hidden="true" />
}

// Feature 3
export function StopIcon() {
  return <Square size={28} strokeWidth={0} fill="currentColor" aria-hidden="true" />
}

/** Listen again (replay in-memory audio; NO new API call). */
export function ReplayIcon() {
  return <Volume2 size={30} strokeWidth={2.4} aria-hidden="true" />
}

export function PlayIcon() {
  return <Play size={34} strokeWidth={0} fill="currentColor" aria-hidden="true" />
}

/** Small refresh (regenerate read-back from edited English; CALLS APIs). */
export function ReadAgainIcon() {
  return <RefreshCw size={24} strokeWidth={2.2} aria-hidden="true" />
}
