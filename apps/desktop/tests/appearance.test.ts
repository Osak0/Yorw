import {readFileSync} from 'node:fs'
import {expect, test} from 'vitest'

function luminance(hex:string) {
  const rgb = hex.match(/../g)!.map(value => parseInt(value,16)/255)
    .map(c => c <= .04045 ? c/12.92 : ((c+.055)/1.055)**2.4)
  return .2126*rgb[0]+.7152*rgb[1]+.0722*rgb[2]
}

for (const mode of ['light','dark','jade','indigo','wisteria']) {
  test(mode+' reading and action contrast',()=>{
    const css = readFileSync(new URL('../src/renderer/design/'+mode+'.css',import.meta.url),'utf8')
    const colors = Object.fromEntries([...css.matchAll(/--([\w-]+): #([a-f0-9]{6});/g)]
      .map(([,name,hex])=>[name,luminance(hex)]))
    function check(text:string,base:string){
      const a=colors[text], b=colors[base]
      expect((Math.max(a,b)+.05)/(Math.min(a,b)+.05),text+' on '+base).toBeGreaterThanOrEqual(4.5)
    }
    for (const bg of ['surface','canvas','sidebar','hover','selected']){
      for (const fg of ['ink','muted','accent']) check(fg,bg)
    }
    check('on-accent','accent')
    check('warning','warning-bg')
    check('danger','danger-bg')
    check('success','surface')
  })
}
