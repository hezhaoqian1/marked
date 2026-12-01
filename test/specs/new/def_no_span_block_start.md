---
renderExact: true
---
[foo
# bar]: /url

[foo
# bar]

[foo
- bar]: /url

[foo
1. bar]: /url

[foo
> bar]: /url

[foo
```
code
```
]: /url

[foo
***
]: /url

[foo
===
]: /url

[foo
---
]: /url

[foo
===	
]: /url

[u1]:
===

[u1]

[u2]:
---

[u2]

[u3]:
-

[u3]

[u4]:
#

[u4]

[u5]:
>

[u5]

[u6]:
***

[u6]

[u7]:
~~~
~~~

[u7]

[t1]: /t1
"a
# h"

[t1]

[t2]: /t2
"a
===
b"

[t2]

[t3]: /t3
"a
---
b"

[t3]

[t4]: /t4
(a
# h)

[t4]

[t5]: /t5
"a
> q"

[t5]

[t6]: /t6 "a
# h"

[t6]

[t7]: /t7 "a
===
b"

[t7]

[ok1
2. bar]: /ok1

[ok1 2. bar]

[ok2
    code]: /ok2

[ok2 code]

[ok3
---]: /ok3

[ok3 ---]

[ok4
***]: /ok4

[ok4 ***]

[ok5
<span>x</span>]: /ok5

[ok5 <span>x</span>]

[ok6
    ===
]: /ok6

[ok6 ===]

[ok7]:
#frag

[ok7]

[ok8]:
<span>

[ok8]

[ok9]: ===

[ok9]

[ok10]: /ok10
"title"
===

[ok10]

[ok11]: /ok11
"title"
# h

[ok11]

[ok12
```bar```]: /ok12

[ok12 ```bar```]

> [bq
> # h]: /bq

[bq # h]

- [li
  # h]: /li

[li # h]

[gfm
a | b
--- | ---
]: /gfm

[gfm a | b --- | ---]

> [bq1]:
===

[bq1]

> [bq2
===
]: /bq2

[bq2 ===]

> > [bq3]:
===

[bq3]

> [bq4]:
> ===

[bq4]

[gfm2
bar
--- | ---
]: /gfm2

[gfm2 bar --- | ---]

[gfm3]: /gfm3
"bar
--- | ---
baz"

[gfm3]

[gfm4]:
/gfm4
"bar
--- | ---
baz"

[gfm4]

[gfm5
    a | b
--- | ---
]: /gfm5

[gfm5 a | b --- | ---]

[gfm6
bar
:---
]: /gfm6

[gfm6 bar :---]
