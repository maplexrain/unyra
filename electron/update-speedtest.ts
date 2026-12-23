/** Electron main-process wrapper around the injectable speed-test core. */
import { net } from 'electron'
import {
  runSpeedTest,
  type SpeedFetch,
  type UpdateSpeedTestResult,
} from './update-speedtest-core'

export type { UpdateSpeedTestResult }

export function runUpdateSpeedTest(): Promise<UpdateSpeedTestResult> {
  return runSpeedTest(net.fetch as unknown as SpeedFetch)
}