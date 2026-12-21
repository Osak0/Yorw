import {expect,test} from 'vitest'
import {parseSkill} from '../src/renderer/research-skills'

test('skill instructions are plain text with a bounded name and description',()=>{
 const source='---\r\nname: read-study\r\ndescription: "核对原文"\r\n---\r\n列出证据'
 expect(parseSkill(source)).toEqual({name:'read-study',description:'核对原文',instructions:'列出证据'})
 for(const invalid of ['../outside','a--b','UPPER','a'.repeat(65)]){
  expect(()=>parseSkill(source.replace('read-study',invalid))).toThrow()
 }
 expect(()=>parseSkill(source+'a'.repeat(12000))).toThrow()
 expect(()=>parseSkill(source.replace('name:', 'name: a\nname:'))).toThrow()
})

test('folded description ends before the next metadata field',()=>{
 const source='---\nname: review\ndescription: >-\n  核对\n  材料\nlicense: MIT\n---\n先读原文'
 expect(parseSkill(source).description).toBe('核对 材料')
})
