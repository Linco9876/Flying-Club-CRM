import { assertEquals, assertThrows, assertRejects } from "jsr:@std/assert@1";
import { assertStripeEventAccount } from "./stripeConnectAccount.ts";
import { reusableFlightCheckout } from "./stripeCheckoutSafety.ts";
import { verifyStripeSignature } from "./stripeWebhookSignature.ts";
import { getActiveStripeMode, getStripeSecretKeyForMode, getStripeSecretStatus } from "./stripeMode.ts";

Deno.test("webhooks only accept the linked club, never platform or another club events", () => {
  assertStripeEventAccount({account:"acct_club"},"acct_club");
  for (const account of [undefined,"acct_other",""]) assertThrows(()=>assertStripeEventAccount({account},"acct_club"));
  assertThrows(()=>assertStripeEventAccount({account:"acct_club"},null));
});
const expected = {flightId:"flight",mode:"test" as const,maximumCents:11000};
const openSession = {id:"cs_test",url:"https://checkout.stripe.com/example",metadata:{flight_log_id:"flight"},livemode:false,status:"open",currency:"aud",amount_total:11000};
Deno.test("flight retries reuse an open link; expired links permit replacement",()=>{
  assertEquals(reusableFlightCheckout(openSession,expected)?.sessionId,"cs_test");
  assertEquals(reusableFlightCheckout({...openSession,status:"expired"},expected),null);
});
Deno.test("completed or unconfirmed links cannot create a second charge",()=>{
  for(const status of ["complete","unknown",undefined]) assertThrows(()=>reusableFlightCheckout({...openSession,status},expected));
});
Deno.test("flight links reject changed allocation, currency, flight or environment",()=>{
  for(const patch of [{amount_total:11001},{amount_total:0},{amount_total:1.5},{currency:"usd"},{livemode:true},{metadata:{flight_log_id:"other"}}]) assertThrows(()=>reusableFlightCheckout({...openSession,...patch},expected));
});
const signed = async (rawBody:string,secret:string,timestamp:number) => {
  const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
  const signature=await crypto.subtle.sign("HMAC",key,new TextEncoder().encode(`${timestamp}.${rawBody}`));
  return `t=${timestamp},v1=${Array.from(new Uint8Array(signature)).map(b=>b.toString(16).padStart(2,"0")).join("")}`;
};
Deno.test("webhook signatures verify original bytes and support signing-key rotation",async()=>{
  const rawBody='{"id":"evt_test"}',secret="whsec_fixture";
  const signatureHeader=await signed(rawBody,secret,Math.floor(Date.now()/1000));
  await verifyStripeSignature({rawBody,secret,signatureHeader:signatureHeader+",v1=invalid"});
  await assertRejects(()=>verifyStripeSignature({rawBody:rawBody+" ",secret,signatureHeader}));
  await assertRejects(()=>verifyStripeSignature({rawBody,secret:"whsec_other",signatureHeader}));
});
Deno.test("webhooks reject unsigned, stale, future and malformed deliveries",async()=>{
  const rawBody="{}",secret="whsec_fixture",now=Math.floor(Date.now()/1000);
  for(const signatureHeader of [null,"t=no,v1=x",await signed(rawBody,secret,now-600),await signed(rawBody,secret,now+600)]) await assertRejects(()=>verifyStripeSignature({rawBody,secret,signatureHeader}));
});
Deno.test("mislabelled live credentials cannot be used as test keys",()=>{
  const old=Deno.env.get("STRIPE_TEST_SECRET_KEY");
  try { Deno.env.set("STRIPE_TEST_SECRET_KEY","sk_live_fixture");assertThrows(()=>getStripeSecretKeyForMode("test"));assertEquals(getStripeSecretStatus().test.secretKey,false); }
  finally {if(old===undefined)Deno.env.delete("STRIPE_TEST_SECRET_KEY");else Deno.env.set("STRIPE_TEST_SECRET_KEY",old);}
});
Deno.test("checkout setup fails closed without payment confirmation webhook",async()=>{
  const oldKey=Deno.env.get("STRIPE_TEST_SECRET_KEY"),oldHook=Deno.env.get("STRIPE_TEST_WEBHOOK_SECRET");
  const client={from:()=>({select:()=>({eq:()=>({maybeSingle:async()=>({data:{stripe_mode:"test"},error:null})})})})};
  try {Deno.env.set("STRIPE_TEST_SECRET_KEY","sk_test_fixture");Deno.env.delete("STRIPE_TEST_WEBHOOK_SECRET");await assertRejects(()=>getActiveStripeMode(client),Error,"payment confirmations");}
  finally {for(const [name,value] of [["STRIPE_TEST_SECRET_KEY",oldKey],["STRIPE_TEST_WEBHOOK_SECRET",oldHook]]){if(value===undefined)Deno.env.delete(name!);else Deno.env.set(name!,value);}}
});
