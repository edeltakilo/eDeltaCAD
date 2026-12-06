Sub Main 
Dim a(102) As Double 
Dim scale As Double 
Dim vLeft As Double 
Dim vBottom As Double 
Dim vRight As Double 
Dim vTop As Double 
Dim j As Integer

a(1) = 8
a(2) = 0
a(3) = 7.968
a(4) = -0.004
a(5) = 7.874
a(6) = -0.018
a(7) = 7.719
a(8) = -0.039
a(9) = 7.505
a(10) = -0.067
a(11) = 7.236
a(12) = -0.102
a(13) = 6.916
a(14) = -0.142
a(15) = 6.55
a(16) = -0.185
a(17) = 6.143
a(18) = -0.23
a(19) = 5.703
a(20) = -0.276
a(21) = 5.236
a(22) = -0.321
a(23) = 4.75
a(24) = -0.363
a(25) = 4.251
a(26) = -0.401
a(27) = 3.749
a(28) = -0.434
a(29) = 3.25
a(30) = -0.458
a(31) = 2.764
a(32) = -0.473
a(33) = 2.297
a(34) = -0.477
a(35) = 1.857
a(36) = -0.469
a(37) = 1.45
a(38) = -0.447
a(39) = 1.084
a(40) = -0.414
a(41) = 0.764
a(42) = -0.367
a(43) = 0.495
a(44) = -0.31
a(45) = 0.281
a(46) = -0.243
a(47) = 0.126
a(48) = -0.169
a(49) = 0.032
a(50) = -0.087
a(51) = 0
a(52) = 0
a(53) = 0.032
a(54) = 0.087
a(55) = 0.126
a(56) = 0.169
a(57) = 0.281
a(58) = 0.243
a(59) = 0.495
a(60) = 0.31
a(61) = 0.764
a(62) = 0.367
a(63) = 1.084
a(64) = 0.414
a(65) = 1.45
a(66) = 0.447
a(67) = 1.857
a(68) = 0.469
a(69) = 2.297
a(70) = 0.477
a(71) = 2.764
a(72) = 0.473
a(73) = 3.25
a(74) = 0.458
a(75) = 3.749
a(76) = 0.434
a(77) = 4.251
a(78) = 0.401
a(79) = 4.75
a(80) = 0.363
a(81) = 5.236
a(82) = 0.321
a(83) = 5.703
a(84) = 0.276
a(85) = 6.143
a(86) = 0.23
a(87) = 6.55
a(88) = 0.185
a(89) = 6.916
a(90) = 0.142
a(91) = 7.236
a(92) = 0.102
a(93) = 7.505
a(94) = 0.067
a(95) = 7.719
a(96) = 0.039
a(97) = 7.874
a(98) = 0.018
a(99) = 7.968
a(100) = 0.004
a(101) = 8
a(102) = 0

dcUpdateDisplay False
If(dcSelectAll) Then dcEraseSelObjs

dcSetSplineParms dcRED, dcSOLID, dcTHIN
dcSetPointParms dcRED, False 
dcSetCircleParms dcBLUE, dcFILL, dcTHIN 

dcCreateSpline a(1), 51, True 

For j = 1 To 51
  dcCreateCircle a(((j-1)*2)+1),a(((j-1)*2)+2), 0.025
  dcCreatePoint a(((j-1)*2)+1),a(((j-1)*2)+2)
Next j

dcViewAll
dcGetViewScaleandRect scale, vLeft, vBottom, vRight, vTop 
dcSetViewScale(scale * 1.1)
dcUpdateDisplay True
dcMarkAsSavedWithoutSaving

End Sub 
