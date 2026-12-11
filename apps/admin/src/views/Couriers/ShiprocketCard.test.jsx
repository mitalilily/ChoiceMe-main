import React from 'react'
import { ChakraProvider } from '@chakra-ui/react'
import { renderToStaticMarkup } from 'react-dom/server.node'
import ShiprocketCard from './ShiprocketCard'

jest.mock('services/axios', () => ({ request: jest.fn() }))
jest.mock('@tanstack/react-query', () => ({
  useQuery: ({ queryKey }) => ({ data: queryKey[0] === 'shiprocketConfiguration'
    ? { configured: true, email: 'api@example.test' }
    : [{ id: 'tracking-get-tracking-through-awb', name: 'Get Tracking through AWB', group: 'Tracking', method: 'GET' }] }),
  useMutation: () => ({ mutate: jest.fn(), isPending: false }),
  useQueryClient: () => ({ invalidateQueries: jest.fn() }),
}))

test('Shiprocket card uses blank credentials and separates account tools from seller billing', () => {
  const host = document.createElement('div')
  host.innerHTML = renderToStaticMarkup(<ChakraProvider><ShiprocketCard /></ChakraProvider>)
  expect(host.querySelector('#shiprocket-password').type).toBe('password')
  expect(host.querySelector('#shiprocket-password').value).toBe('')
  expect(host.querySelector('#shiprocket-email').value).toBe('')
  expect(host.querySelector('#shiprocket-email').placeholder).toBe('api@example.test')
  expect(host.querySelector('button').disabled).toBe(true)
  expect(host.textContent).toContain('do not debit a ChoiceMee wallet')
  expect(host.textContent).toContain('Load / Refresh Couriers')
  expect(host.textContent).not.toMatch(/shiprocket/i)
  expect(host.querySelector('select option:last-child').value).toBe('tracking-get-tracking-through-awb')
})
