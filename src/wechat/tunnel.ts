import { execFileSync, spawn } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { Agent } from 'node:https'
import { tmpdir, userInfo } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { Duplex, Readable, Writable } from 'node:stream'
import { connect } from 'node:tls'
import { readGroup } from '../doctor.ts'

export const host = 'api.weixin.qq.com'

export function config(group: 'ssh' | 'wechat') {
  const local = readGroup(`.env.${group}`)
  return (key: string) => {
    const value = (process.env[key] ?? local[key])?.trim()
    if (!value)
      throw new Error(`缺少配置 ${key}`)
    return value
  }
}

export async function withTunnel<T>(run: (agent: Agent) => Promise<T>) {
  const get = config('ssh')
  const server = get('SSH_HOST')
  const port = get('SSH_PORT')
  const username = get('SSH_USERNAME')
  if (!/^[\w.-]+$/.test(server) || server.startsWith('-') || !/^\d{1,5}$/.test(port))
    throw new Error('请检查 SSH_HOST 和 SSH_PORT')
  const dir = await mkdtemp(join(tmpdir(), 'draft-flow-'))
  const key = join(dir, 'identity')
  const known = join(dir, 'known_hosts')
  const agent = new Agent({ keepAlive: true, maxSockets: 1 })
  try {
    if (process.platform === 'win32') {
      execFileSync('icacls.exe', [
        dir,
        '/inheritance:r',
        '/grant:r',
        `${userInfo().username}:(OI)(CI)F`
      ], { windowsHide: true, stdio: 'ignore' })
    }
    for (const [path, field] of [
      [key, 'SSH_PRIVATE_KEY'],
      [known, 'SSH_KNOWN_HOSTS']
    ] as const)
      await writeFile(path, `${get(field).replaceAll('\r', '')}\n`, { mode: 0o600 })

    // OpenSSH 直接把标准流转发给微信。没有本地监听端口，也没有直连回退。
    agent.createConnection = () => {
      const ssh = spawn('ssh', [
        '-F',
        'none',
        '-T',
        '-o',
        'BatchMode=yes',
        '-o',
        'IdentitiesOnly=yes',
        '-o',
        'IdentityAgent=none',
        '-o',
        'StrictHostKeyChecking=yes',
        '-o',
        'GlobalKnownHostsFile=none',
        '-o',
        `UserKnownHostsFile="${known.replaceAll('\\', '/')}"`,
        '-o',
        'ConnectTimeout=12',
        '-o',
        'UpdateHostKeys=no',
        '-i',
        key,
        '-p',
        port,
        '-l',
        username,
        '-W',
        `${host}:443`,
        server
      ], {
        windowsHide: true,
        env: {
          PATH: process.env.PATH,
          SystemRoot: process.env.SystemRoot,
          ProgramData: process.env.ProgramData,
          USERPROFILE: process.env.USERPROFILE,
          HOME: process.env.HOME
        },
        stdio: ['pipe', 'pipe', 'ignore']
      })
      const pipe = Duplex.fromWeb({
        readable: Readable.toWeb(ssh.stdout),
        writable: Writable.toWeb(ssh.stdin)
      })
      const socket = connect({ socket: pipe, servername: host, rejectUnauthorized: true })
      ssh.on('error', () => socket.destroy(new Error('无法启动 SSH')))
      ssh.on('exit', () => socket.destroy())
      socket.on('close', () => {
        ssh.kill()
        pipe.destroy()
      })
      return socket
    }
    return await run(agent)
  }
  finally {
    agent.destroy()
    await rm(dir, { recursive: true, force: true, maxRetries: 3 })
  }
}
