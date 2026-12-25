"use client"

import { SshKeyGenTool, useVault } from "@NamelessLiberty/akaromi-lib"

export default function SshToolPage() {
  const vault = useVault()
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <SshKeyGenTool
        onSaveToVault={
          vault.isUnlocked
            ? async (key) => {
                await vault.createCipher({
                  type: "SSH_KEY",
                  title: key.comment || `SSH Key (${key.algorithm})`,
                  data: {
                    itemType: "ssh",
                    keyType: key.algorithm,
                    publicKey: key.publicKeyOpenSsh,
                    privateKey: key.privateKeyPem,
                    fingerprint: key.fingerprintSha256,
                    comment: key.comment,
                  },
                })
              }
            : undefined
        }
      />
    </div>
  )
}
