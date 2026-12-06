Sub Main

Dim r As Double
Dim a As Double
Dim s(500) As Double
Dim n As Double

dcUpdateDisplay False
dcSelectAll
If dcIsSelected Then dcEraseSelObjs
dcSetSplineParms dcRED, dcFILL, dcNORMAL

r = 2
a = 0
n = 0

While r > 0
  n = n + 1
  s(n*2-1) = Cos(a*5/180*3.14)*r
  s(n*2) = Sin(a*5/180*3.14)*r
  r = r - .01
  a = a + 5
Wend

dcCreateSpline s(1), n, False

dcViewAll
dcUpdateDisplay True

End Sub
