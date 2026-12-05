import { Router } from 'express'
import { eq } from 'drizzle-orm'
import { randomBytes } from 'crypto'
import multer from 'multer'
import { requireAuth } from '../middlewares/requireAuth'
import { isAdminMiddleware } from '../middlewares/isAdmin'
import { db } from '../models/client'
import { users } from '../models/schema/users'
import { courierCredentials } from '../models/schema/courierCredentials'
import { SHIPROCKET_ENDPOINTS } from '../models/services/couriers/shiprocketEndpoints'
import { ShiprocketApiService, ShiprocketError } from '../models/services/couriers/shiprocketApi.service'
import { getShiprocketConfig, getShiprocketService, shiprocketEnabled, syncShiprocketCouriers } from '../models/services/shiprocketIntegration.service'
import { shiprocketWarehouseStatus, syncAllShiprocketWarehouses } from '../models/services/shiprocketWarehouse.service'

const router=Router()
router.use(requireAuth,isAdminMiddleware)
const handle=(fn:any)=>async(req:any,res:any)=>{res.setHeader('Cache-Control','no-store');try{await fn(req,res)}catch(e:any){res.status(e instanceof ShiprocketError?e.statusCode:500).json({success:false,message:e instanceof ShiprocketError?e.message:'Shiprocket operation could not be completed.'})}}
router.get('/configuration',handle(async(_req:any,res:any)=>{const c=await getShiprocketConfig();res.json({success:true,data:{email:c.email||'',configured:!!(c.token||(c.email&&c.password)),bookingEnabled:shiprocketEnabled(),callbackConfigured:!!c.webhookSecret,callbackUrl:'https://api.choicemee.in/api/webhooks/carrier-events',trackingMode:'authenticated-polling-with-secure-callback-reconciliation'}})}))
router.put('/configuration',handle(async(req:any,res:any)=>{
  if(Object.keys(req.body||{}).some(k=>!['email','password'].includes(k)))throw new ShiprocketError('Only API-user email and password are accepted.',400)
  const email=String(req.body.email||'').trim(),password=req.body.password
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||typeof password!=='string'||password.length<8||password.length>255||/[\r\n]/.test(password))throw new ShiprocketError('Valid API-user email and password are required.',400)
  await new ShiprocketApiService({email,password}).authorization()
  const [existing]=await db.select().from(courierCredentials).where(eq(courierCredentials.provider,'shiprocket')).limit(1)
  const values={provider:'shiprocket',apiBase:'https://apiv2.shiprocket.in/v1/external',username:email,password,apiKey:'',webhookSecret:existing?.webhookSecret||randomBytes(32).toString('hex')}
  await db.insert(courierCredentials).values(values).onConflictDoUpdate({target:courierCredentials.provider,set:{...values,updatedAt:new Date()}})
  res.json({success:true,data:{configured:true},message:'Shiprocket credentials verified and saved. Configure seller rate cards and enable the desired couriers.'})
}))
// Account-wide raw tools are restricted to the actual admin role, not courier employees.
router.use(async(req:any,res:any,next:any)=>{try{
  const [u]=await db.select({role:users.role}).from(users).where(eq(users.id,req.user.sub)).limit(1)
  if(u?.role!=='admin')return res.status(403).json({success:false,message:'Account-wide Shiprocket operations require an administrator.'})
  next()
}catch{res.status(503).json({success:false,message:'Administrator authorization unavailable.'})}})
router.get('/operations',handle(async(_req:any,res:any)=>res.json({success:true,data:SHIPROCKET_ENDPOINTS})))
router.post('/sync-couriers',handle(async(_req:any,res:any)=>res.json({success:true,data:await syncShiprocketCouriers()})))
router.get('/warehouses/status',handle(async(_req:any,res:any)=>res.json({success:true,data:await shiprocketWarehouseStatus()})))
router.post('/warehouses/sync',handle(async(_req:any,res:any)=>res.json({success:true,data:await syncAllShiprocketWarehouses(10)})))
router.post('/operations/:operation',multer({storage:multer.memoryStorage(),limits:{fileSize:16*1024*1024}}).single('file'),handle(async(req:any,res:any)=>{
  const spec=SHIPROCKET_ENDPOINTS.find(s=>s.id===req.params.operation)
  if(!spec)throw new ShiprocketError('Unknown Shiprocket operation.',404)
  let envelope:any
  try { envelope=req.file?JSON.parse(req.body.input||'{}'):(req.body||{}) } catch { throw new ShiprocketError('Request envelope must be valid JSON.',400) }
  if(!envelope||typeof envelope!=='object'||Array.isArray(envelope))throw new ShiprocketError('Request envelope must be an object.',400)
  // Explicit action-time acknowledgement protects account-wide writes from accidental UI clicks.
  if(spec.method!=='GET'&&envelope.confirm!==spec.id)throw new ShiprocketError('Confirm this exact operation ID before submitting an account-wide mutation.',400)
  const service=await getShiprocketService()
  const data=await service.invoke(spec.id,{path:envelope.path,query:envelope.query,body:envelope.body,
    ...(req.file?{file:{buffer:req.file.buffer,name:req.file.originalname}}:{})})
  console.info('[Shiprocket] Admin operation completed',{operation:spec.id,method:spec.method})
  res.json({success:true,data})
}))
router.use((error:any,_req:any,res:any,_next:any)=>res.status(error instanceof multer.MulterError?400:500).json({success:false,message:error instanceof multer.MulterError?'Upload must contain one CSV file up to 16 MB.':'Shiprocket operation could not be completed.'}))
export default router
