export function decodeToolFixture(content:string){
 const result=JSON.parse(content)
 return result?.data&&typeof result.ok==='boolean'&&Array.isArray(result.sources)?result.data:result
}
