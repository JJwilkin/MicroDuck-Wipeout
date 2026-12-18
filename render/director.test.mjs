import assert from 'node:assert/strict'
import {director} from './director.ts'
const d=director({frames:{t:[0,8]},ducks:[{}, {ghost:true}],events:[
 {t:2,type:'fall',duck:1},{t:4,type:'hit',duck:0},{t:5,type:'fall',duck:0}
]})
assert.deepEqual([d.duration,d.shot(3.5),d.at(5),d.at(6.08),d.at(11.08),d.clock(6)],
 [14,{view:'obstacle',duck:0},{t:5,review:false},{t:2.58,review:true},{t:5.08,review:false},12])
