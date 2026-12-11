import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Badge, Box, Button, Checkbox, Flex, FormControl, FormLabel, Input, Link, Select, Text, Textarea, VStack, useToast } from '@chakra-ui/react'
import api from 'services/axios'

const safeRequest = async (method, path, body) => {
  try { const response = await api.request({ method, url: `/admin/couriers/shiprocket${path}`, data: body }); return response.data.data }
  catch { throw new Error('Carrier request failed. Check permissions, credentials and operation parameters.') }
}
export default function ShiprocketCard() {
  const toast = useToast(), client = useQueryClient()
  const [email, setEmail] = useState(''), [password, setPassword] = useState('')
  const [selected, setSelected] = useState(''), [input, setInput] = useState('{\n  "path": {},\n  "query": {},\n  "body": {}\n}'), [confirmed, setConfirmed] = useState(false), [file, setFile] = useState(null), [result, setResult] = useState('')
  const config = useQuery({ queryKey: ['shiprocketConfiguration'], queryFn: () => safeRequest('GET', '/configuration'), retry: false })
  const operations = useQuery({ queryKey: ['shiprocketOperations'], queryFn: () => safeRequest('GET', '/operations'), retry: false })
  const operation = operations.data?.find(item => item.id === selected)
  const save = useMutation({ gcTime: 0, retry: false,
    mutationFn: () => safeRequest('PUT', '/configuration', { email: email.trim(), password }),
    onSuccess: () => { setPassword(''); client.invalidateQueries({ queryKey: ['shiprocketConfiguration'] }); toast({ title: 'Carrier credentials verified and saved', status: 'success' }) },
    onError: () => { setPassword(''); toast({ title: 'Could not save carrier credentials', status: 'error' }) },
  })
  const sync = useMutation({ retry: false, mutationFn: () => safeRequest('POST', '/sync-couriers'),
    onSuccess: data => { client.invalidateQueries({ queryKey: ['couriers'] }); toast({ title: `${data.synced} couriers loaded`, description: 'Set seller rates and enable the desired courier services.', status: 'success' }) },
    onError: () => toast({ title: 'Courier sync failed', status: 'error' }),
  })
  const run = useMutation({ gcTime: 0, retry: false, mutationFn: async () => {
    const payload = JSON.parse(input)
    if (operation.method !== 'GET') payload.confirm = operation.id
    if (operation.multipart) { const form = new FormData(); form.append('input', JSON.stringify(payload)); form.append('file', file); return safeRequest('POST', `/operations/${operation.id}`, form) }
    return safeRequest('POST', `/operations/${operation.id}`, payload)
  }, onSuccess: data => { setResult(JSON.stringify(data, null, 2).replace(/shiprocket/gi, 'Carrier Network')); setConfirmed(false) }, onError: () => setResult('Operation failed. Review the official request fields and account permissions. No automatic retry was made.') })
  return <Box borderWidth="1px" borderRadius="lg" p={5} minW={{ base: 0, md: '320px' }} w="100%" flex="1" maxW="700px" alignSelf="flex-start">
    <VStack spacing={4} align="stretch">
      <Flex justify="space-between" gap={2} flexWrap="wrap"><Text fontWeight="semibold">Carrier Network</Text><Badge colorScheme={config.data?.configured ? 'green' : 'orange'}>{config.data?.configured ? 'Credentials saved' : 'API credentials required'}</Badge></Flex>
      <FormControl><FormLabel htmlFor="shiprocket-email">API-user Email</FormLabel><Input id="shiprocket-email" type="email" value={email} placeholder={config.data?.email || 'API-user email'} onChange={e => setEmail(e.target.value)} /></FormControl>
      <FormControl><FormLabel htmlFor="shiprocket-password">API-user Password</FormLabel><Input id="shiprocket-password" type="password" autoComplete="new-password" value={password} onChange={e => setPassword(e.target.value)} /></FormControl>
      <Text fontSize="sm" color="gray.500">Credentials are verified before saving and are never returned. Existing courier settings and seller wallet balances are unchanged. Configure rate cards and enable the desired courier services before booking.</Text>
      <Button colorScheme="blue" isDisabled={!email.trim() || !password} isLoading={save.isPending} onClick={() => save.mutate()}>Verify &amp; Save Credentials</Button>
      {!!operations.data && <>
        <Button variant="outline" isLoading={sync.isPending} onClick={() => sync.mutate()}>Load / Refresh Couriers</Button>
        <Text fontWeight="semibold">API Operations — {operations.data.length} documented variants</Text>
        <Text fontSize="sm" color="orange.600">Administrator-only, account-wide operations. Direct carrier operations are not seller bookings and do not debit a ChoiceMee wallet. Use the normal order flow for billed shipments. Mutations change real carrier data.</Text>
        <Link href="https://apidocs.shiprocket.in/" isExternal color="blue.500">Official request parameters and examples</Link>
        <FormControl><FormLabel>Operation</FormLabel><Select value={selected} onChange={e => { setSelected(e.target.value); setConfirmed(false); setResult(''); setFile(null) }}><option value="">Select an API</option>{operations.data.map(item => <option key={item.id} value={item.id}>{item.group} — {item.name} ({item.method})</option>)}</Select></FormControl>
        {operation && <>
          <Text fontSize="xs" overflowWrap="anywhere">{operation.method} {operation.path}</Text>
          <FormControl><FormLabel>Request envelope: path, query, body</FormLabel><Textarea value={input} onChange={e => setInput(e.target.value)} fontFamily="mono" rows={8} /></FormControl>
          {operation.multipart && <Input type="file" accept=".csv" onChange={e => setFile(e.target.files?.[0] || null)} />}
          {operation.method !== 'GET' && <Checkbox isChecked={confirmed} onChange={e => setConfirmed(e.target.checked)}>I authorize this operation on the live carrier account.</Checkbox>}
          <Button colorScheme={operation.method === 'GET' ? 'blue' : 'orange'} isDisabled={(operation.method !== 'GET' && !confirmed) || (operation.multipart && !file)} isLoading={run.isPending} onClick={() => run.mutate()}>Run {operation.name}</Button>
        </>}
        {!!result && <Textarea aria-label="Carrier operation result" value={result} readOnly rows={10} fontFamily="mono" />}
      </>}
    </VStack>
  </Box>
}
